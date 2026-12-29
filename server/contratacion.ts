import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAccessibleProjectIds, getModuleLevelRequest, getSessionUser } from './admin-auth.js';
import { CAMPO_CUENTA_LABEL, CHECKLIST_CONTRATISTA, COLUMNS, DOCUMENTOS_OPCIONES, ESTADOS_CUENTA, camposFaltantes, leerPestana, normalizeText, type PlantillaLeida } from './contratacion-plantilla.js';
import { readSheetsToken } from './google-oauth.js';
import { getSheetValues, getSpreadsheetInfo } from './google-sheets.js';
import { getDriveAccessToken, listDriveChildren } from './google-drive.js';
import {
  DriveError, descargarParaVer, esCarpeta, extraerTexto, guardarEnCarpeta, idDeEnlaceDrive, listarArchivos, mensajeDeLectura, metadatos, sePuedeLeer, sePuedeVer,
  type ArchivoDrive,
} from './contratacion-documentos.js';
import { SIN_IDENTIFICAR, TIPOS_DOCUMENTO, cedulaDePlanilla, clasificarDocumento, contieneCedula, revisarPlanilla } from './contratacion-documentos-tipos.js';
import { resumenIbc, revisarIbc } from './contratacion-ibc.js';
import { CertificadoError, descargarCertificadoSOI } from './contratacion-certificados.js';
import { codigoEpsDePlanilla, epsDePlanilla } from './contratacion-eps.js';
import {
  AFPS_ARL, DATOS_ARL_VACIOS, DOCUMENTO_ARL, EMPRESA_ARL_VACIA, NIT_CON_SUBEMPRESA, PREFIJO_DEVOLUCION_ARL, PREFIJO_NOVEDAD_ARL, SEXOS_ARL, SUBSANACION_NOVEDAD_ARL, TIPOS_DOCUMENTO_ARL,
  TIPOS_DOCUMENTO_CONTRATANTE, claveCargo, esObservacionArl, type DatosArl, type EmpresaArl,
} from './contratacion-arl.js';

// Seguimiento del personal contratado y sus cuentas de cobro. Vive fuera de
// api/ (tope de 12 funciones de Vercel Hobby) y se despacha desde
// api/catalogs.ts por `kind`.

type SqlClient = ReturnType<typeof import('@neondatabase/serverless').neon>;

const KINDS = [
  'contratacionProyectos', 'contratacion', 'contratista', 'contratacionCuenta',
  'contratacionImport', 'contratacionHoja', 'contratacionDocumentos', 'contratacionArchivo',
  'contratistaDocumentosGenerales', 'contratistaDocumentoArchivo',
  'contratacionObservacion', 'contratacionHistorial', 'contratacionDevolucion', 'contratacionChecklist',
  'contratistaHistorial', 'contratistaObservacion', 'contratacionCertificado',
  'contratacionArl', 'contratacionArlCampo', 'contratacionNovedadArl', 'arlEmpresa', 'arlAfiliacion',
] as const;
// La sección ARL tiene sus propios permisos (módulos arl y arl_afiliacion).
const KINDS_ARL = ['contratacionArl', 'contratacionArlCampo', 'contratacionNovedadArl', 'arlEmpresa', 'arlAfiliacion'] as const;
type ContratacionKind = (typeof KINDS)[number];

export function isContratacionKind(kind: unknown): kind is ContratacionKind {
  return typeof kind === 'string' && (KINDS as readonly string[]).includes(kind);
}

class HttpError extends Error {
  // meta viaja en la respuesta, para que la pantalla sepa qué ofrecer.
  constructor(public status: number, message: string, public meta: Record<string, unknown> = {}) {
    super(message);
  }
}

const text = (value: unknown) => String(value ?? '').trim();

function parseId(value: unknown, label: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${label} es obligatorio.`);
  return id;
}

function parseDate(value: unknown, label: string): string | null {
  const raw = text(value);
  if (!raw) return null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    throw new HttpError(400, `${label}: la fecha no es válida.`);
  }
  return raw;
}

function parsePeriodo(value: unknown): string {
  const raw = text(value);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) throw new HttpError(400, 'El mes de la cuenta es obligatorio.');
  return `${raw}-01`;
}

function parseHonorarios(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new HttpError(400, 'Los honorarios deben ser un número positivo.');
  return amount;
}

function parseOption(value: unknown, options: readonly string[], fallback: string, label: string): string {
  const raw = text(value) || fallback;
  if (!options.includes(raw)) throw new HttpError(400, `${label}: "${raw}" no es una opción válida.`);
  return raw;
}

// La cédula se compara y se guarda sin puntos ni espacios, para que
// "1.047.000" y "1047000" sean la misma persona.
const normalizeCedula = (value: unknown) => text(value).replace(/[.\s]/g, '');
const normalizeName = (nombres: unknown, apellidos: unknown) => normalizeText(`${text(nombres)} ${text(apellidos)}`);

// Se guarda normalizado (siempre como enlace de carpeta), para que no
// importe si lo que se pegó trae parámetros extra como "?usp=sharing".
function parseCarpetaDrive(value: unknown): string {
  const raw = text(value);
  if (!raw) return '';
  const id = idDeEnlaceDrive(raw);
  if (!id) throw new HttpError(400, 'La carpeta de Drive no es un enlace válido (https://drive.google.com/drive/folders/…).');
  return `https://drive.google.com/drive/folders/${id}`;
}

function parseContratista(data: any) {
  const nombres = text(data?.nombres);
  if (!nombres) throw new HttpError(400, 'Los nombres son obligatorios.');
  return {
    nombres,
    apellidos: text(data?.apellidos),
    cedula: normalizeCedula(data?.cedula),
    celular: text(data?.celular),
    celular2: text(data?.celular2),
    cargo: text(data?.cargo),
    municipio: text(data?.municipio),
    eps: text(data?.eps),
    fechaExpedicionCedula: parseDate(data?.fechaExpedicionCedula, 'Fecha de expedición de la cédula'),
    honorarios: parseHonorarios(data?.honorarios),
    fechaSolicitudDocumentos: parseDate(data?.fechaSolicitudDocumentos, 'Solicitud de documentos'),
    documentosCompletos: parseOption(data?.documentosCompletos, DOCUMENTOS_OPCIONES, 'Pendiente', 'Documentos completos'),
    fechaSolicitudJuridica: parseDate(data?.fechaSolicitudJuridica, 'Solicitud a jurídica'),
    fechaRecepcionContrato: parseDate(data?.fechaRecepcionContrato, 'Recepción de contrato'),
    numeroContrato: text(data?.numeroContrato),
    fechaInicio: parseDate(data?.fechaInicio, 'Fecha de inicio'),
    fechaFin: parseDate(data?.fechaFin, 'Fecha de fin'),
    fechaLiquidacion: parseDate(data?.fechaLiquidacion, 'Liquidación anticipada'),
    motivoLiquidacion: text(data?.motivoLiquidacion),
    observaciones: text(data?.observaciones),
    carpetaDrive: parseCarpetaDrive(data?.carpetaDrive),
    datosArl: parseDatosArl(data),
  };
}

// Datos de la plantilla ARL. Vienen sueltos en data (desde la ficha o la
// sección ARL) o agrupados en data.datosArl (lo ya guardado).
function parseDatosArl(data: any): DatosArl {
  const valor = (key: keyof DatosArl) => (data && key in data ? data[key] : data?.datosArl?.[key]);
  const opcion = (key: keyof DatosArl, opciones: readonly { value: string }[], label: string) => {
    const raw = text(valor(key));
    if (raw && !opciones.some((o) => o.value === raw)) throw new HttpError(400, `${label}: "${raw}" no es una opción válida.`);
    return raw;
  };
  const correo = text(valor('correo'));
  if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) throw new HttpError(400, `El correo "${correo}" no es válido.`);
  const actividadEconomica = text(valor('actividadEconomica'));
  if (actividadEconomica && !/^\d{7}$/.test(actividadEconomica)) throw new HttpError(400, 'La actividad económica tiene 7 dígitos.');
  return {
    ...DATOS_ARL_VACIOS,
    tipoDocumento: opcion('tipoDocumento', TIPOS_DOCUMENTO_ARL, 'Tipo de documento'),
    fechaNacimiento: parseDate(valor('fechaNacimiento'), 'Fecha de nacimiento'),
    sexo: opcion('sexo', SEXOS_ARL, 'Sexo'),
    correo,
    direccion: text(valor('direccion')),
    municipioResidencia: text(valor('municipioResidencia')),
    afp: opcion('afp', AFPS_ARL, 'AFP'),
    actividadEconomica,
  };
}

function parseEmpresaArl(data: any): Omit<EmpresaArl, 'id'> {
  const nombre = text(data?.nombre);
  if (!nombre) throw new HttpError(400, 'El nombre de la empresa es obligatorio.');
  const codigo = (value: unknown, opciones: number[], label: string) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!opciones.includes(n)) throw new HttpError(400, `${label}: "${value}" no es un código válido.`);
    return n;
  };
  const digitos = (value: unknown, largo: number, label: string) => {
    const raw = text(value).replace(/[.\s-]/g, '');
    if (raw && !new RegExp(`^\\d{${largo}}$`).test(raw)) throw new HttpError(400, `${label} debe tener ${largo} dígitos.`);
    return raw;
  };
  const tipoDocumento = text(data?.tipoDocumento) || 'NI';
  if (!(TIPOS_DOCUMENTO_CONTRATANTE as readonly string[]).includes(tipoDocumento)) throw new HttpError(400, 'Tipo de documento de la empresa no válido.');
  const nit = digitos(data?.nit, 9, 'El NIT (sin dígito de verificación)');
  const subEmpresa = text(data?.subEmpresa).replace(/\D/g, '');
  return {
    ...EMPRESA_ARL_VACIA,
    nombre, tipoDocumento, nit,
    actividadEconomica: digitos(data?.actividadEconomica, 7, 'La actividad económica a ejecutar'),
    actividadCentroTrabajo: digitos(data?.actividadCentroTrabajo, 7, 'La actividad del centro de trabajo'),
    tipoContrato: codigo(data?.tipoContrato, [1, 2, 3], 'Tipo de contrato'),
    naturaleza: codigo(data?.naturaleza, [1, 2], 'Naturaleza del contrato'),
    subEmpresa: nit === NIT_CON_SUBEMPRESA ? subEmpresa : '',
    suministraTransporte: data?.suministraTransporte === 'S' ? 'S' : 'N',
    taxista: data?.taxista === 'SI' ? 'SI' : 'NO',
    activa: data?.activa !== false,
  };
}

// Empresas contratantes, las activas primero.
const fetchEmpresasArl = async (sql: SqlClient): Promise<EmpresaArl[]> =>
  ((await sql`SELECT empresa_id AS id, nombre, config, activa FROM arl_empresas ORDER BY activa DESC, nombre`) as any[])
    .map((r) => ({ ...EMPRESA_ARL_VACIA, ...(r.config ?? {}), id: String(r.id), nombre: r.nombre, activa: r.activa }));

const fetchAfiliaciones = (sql: SqlClient, contratistaId: number) => sql`
  SELECT afiliacion_id::text AS id, contratista_id::text AS "contratistaId", empresa_id::text AS "empresaId", empresa_nombre AS "empresaNombre", nit,
    actividad_economica AS "actividadEconomica", estado, descargada_por AS "descargadaPor", descargada_en AS "descargadaEn",
    confirmada_por AS "confirmadaPor", confirmada_en AS "confirmadaEn"
  FROM arl_afiliaciones WHERE contratista_id = ${contratistaId} ORDER BY descargada_en DESC
` as unknown as Promise<any[]>;

// Puntos del checklist de documentos que señala una observación, cada uno
// con su propia nota (label se guarda tal cual venga, para que el historial
// no cambie de texto si algún día se edita la etiqueta del checklist).
function parseDocumentosObservados(value: unknown): { key: string; label: string; nota: string }[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item: any) => ({ key: text(item?.key), label: text(item?.label), nota: text(item?.nota) }))
    .filter((item) => item.key);
}

// Fin después del inicio; la liquidación anticipada, entre los dos.
function validarFechasContrato(c: { fechaInicio: string | null; fechaFin: string | null; fechaLiquidacion: string | null }) {
  if (c.fechaInicio && c.fechaFin && c.fechaFin < c.fechaInicio) throw new HttpError(400, 'La fecha de fin no puede ser anterior a la de inicio.');
  if (c.fechaLiquidacion && c.fechaInicio && c.fechaLiquidacion < c.fechaInicio) throw new HttpError(400, 'La liquidación anticipada no puede ser anterior a la fecha de inicio.');
  if (c.fechaLiquidacion && c.fechaFin && c.fechaLiquidacion >= c.fechaFin) throw new HttpError(400, 'La liquidación anticipada debe ser antes de la fecha de fin del contrato.');
}

// No se puede abrir una cuenta nueva mientras tenga una anterior sin
// radicar: se radican en orden, una por una.
async function assertSinPendientesAntes(sql: SqlClient, contratistaId: number, periodo: string) {
  const [pendiente] = (await sql`
    SELECT TO_CHAR(periodo, 'YYYY-MM') AS periodo FROM cuentas_cobro
    WHERE contratista_id = ${contratistaId} AND periodo < ${periodo}::date AND estado = 'Pendiente por radicar'
    ORDER BY periodo LIMIT 1
  `) as any[];
  if (pendiente) throw new HttpError(409, `Esta persona todavía tiene sin radicar la cuenta de ${fmtPeriodoEs(pendiente.periodo)}. Radícala antes de abrir una nueva.`);
}

function fmtPeriodoEs(periodo: string): string {
  const [y, m] = periodo.split('-');
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return `${MESES[Number(m) - 1] ?? m} ${y}`;
}

// Abre la cuenta del mes ("Pendiente por radicar") para todo el personal de
// ese proyecto que aún no la tiene. Quien inicia después de ese mes, o
// terminó (o se liquidó) antes, queda por fuera; y quien todavía tiene una
// cuenta anterior sin radicar tampoco (se radican en orden, una por una).
// El INSERT es idempotente (ON CONFLICT DO NOTHING): repetirlo no duplica
// nada, así que el barrido automático puede llamarlo todos los días del mes.
async function generarCuentasDelMes(sql: SqlClient, projectId: number, periodo: string) {
  return (await sql`
    INSERT INTO cuentas_cobro (contratista_id, numero, periodo)
    SELECT c.contratista_id, COALESCE((SELECT MAX(cc.numero) FROM cuentas_cobro cc WHERE cc.contratista_id = c.contratista_id), 0) + 1, ${periodo}::date
    FROM contratistas c
    WHERE c.proyecto_id = ${projectId}
      AND (c.fecha_inicio IS NULL OR c.fecha_inicio < (${periodo}::date + INTERVAL '1 month'))
      AND (COALESCE(c.fecha_liquidacion, c.fecha_fin) IS NULL OR COALESCE(c.fecha_liquidacion, c.fecha_fin) >= ${periodo}::date)
      AND NOT EXISTS (
        SELECT 1 FROM cuentas_cobro cc2
        WHERE cc2.contratista_id = c.contratista_id AND cc2.periodo < ${periodo}::date AND cc2.estado = 'Pendiente por radicar'
      )
    ON CONFLICT (contratista_id, periodo) DO NOTHING
    RETURNING cuenta_id AS id
  `) as any[];
}

function colombiaMonthStart(): string {
  const d = new Date(Date.now() - 5 * 60 * 60 * 1000); // hora Colombia (UTC-5 todo el año)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

// Llamado por el barrido automático (cron cada 15 min, server/sweep-config no
// aplica: no es un chequeo diario de hora sino un INSERT idempotente que da
// igual repetir) en vez del botón manual "Abrir cuentas del mes" que existía
// antes. De paso resuelve solo, sin que un admin tenga que volver a entrar,
// a quien se vuelve elegible a mitad de mes (ej. alguien cuya fecha de fin
// se completó después de que ya había corrido la generación de ese mes).
export async function handleContratacionGeneracionAutomatica(sql: SqlClient) {
  const periodo = colombiaMonthStart();
  const proyectos = (await sql`SELECT proyecto_id AS id FROM contratacion_proyectos`) as any[];
  const resultado: { projectId: number; creadas: number }[] = [];
  for (const { id } of proyectos) {
    const projectId = Number(id);
    const rows = await generarCuentasDelMes(sql, projectId, periodo);
    if (rows.length > 0) {
      await registrar(sql, null, rows.map((row: any) => ({ cuentaId: Number(row.id), accion: 'creada', detalle: 'Al abrir las cuentas del mes (automático)' })));
    }
    resultado.push({ projectId, creadas: rows.length });
  }
  return { periodo, proyectos: resultado };
}

function parseCuenta(data: any) {
  return {
    estado: parseOption(data?.estado, ESTADOS_CUENTA, 'Pendiente por radicar', 'Estado de la cuenta'),
    fechaRecepcion: parseDate(data?.fechaRecepcion, 'Recepción de la cuenta'),
    fechaDevolucion: parseDate(data?.fechaDevolucion, 'Devolución'),
    motivoDevolucion: text(data?.motivoDevolucion),
    fechaRecepcionCorregida: parseDate(data?.fechaRecepcionCorregida, 'Recepción de la cuenta corregida'),
    fechaAprobacionEjecucion: parseDate(data?.fechaAprobacionEjecucion, 'Aprobación del área de ejecución'),
    fechaAprobacionJuridica: parseDate(data?.fechaAprobacionJuridica, 'Aprobación del área jurídica'),
    fechaEnvioPago: parseDate(data?.fechaEnvioPago, 'Envío a pago'),
    observaciones: text(data?.observaciones),
  };
}

// Al crear o editar una cuenta en la app. La importación no pasa por aquí: la
// plantilla puede venir sin fechas y se guarda como viene.
function parseCuentaCompleta(data: any) {
  const cuenta = parseCuenta(data);
  const faltan = camposFaltantes(cuenta);
  if (faltan.length > 0) {
    throw new HttpError(400, `Para el estado "${cuenta.estado}" falta: ${faltan.map((campo) => CAMPO_CUENTA_LABEL[campo]).join(', ')}.`);
  }
  return cuenta;
}

const fetchContratistas = (sql: SqlClient, projectId: number, id: number | null = null) => sql`
  SELECT contratista_id AS id, proyecto_id AS "projectId", numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio,
    eps, TO_CHAR(fecha_expedicion_cedula, 'YYYY-MM-DD') AS "fechaExpedicionCedula",
    honorarios_mensuales AS honorarios,
    TO_CHAR(fecha_solicitud_documentos, 'YYYY-MM-DD') AS "fechaSolicitudDocumentos",
    documentos_completos AS "documentosCompletos",
    TO_CHAR(fecha_solicitud_juridica, 'YYYY-MM-DD') AS "fechaSolicitudJuridica",
    TO_CHAR(fecha_recepcion_contrato, 'YYYY-MM-DD') AS "fechaRecepcionContrato",
    numero_contrato AS "numeroContrato",
    TO_CHAR(fecha_inicio, 'YYYY-MM-DD') AS "fechaInicio",
    TO_CHAR(fecha_fin, 'YYYY-MM-DD') AS "fechaFin",
    TO_CHAR(fecha_liquidacion, 'YYYY-MM-DD') AS "fechaLiquidacion",
    motivo_liquidacion AS "motivoLiquidacion",
    observaciones,
    carpeta_drive AS "carpetaDrive",
    datos_arl AS "datosArl",
    -- Cada punto marcado, con el nombre de quien lo marcó.
    (SELECT COALESCE(jsonb_object_agg(e.key, e.value || jsonb_build_object('nombre', COALESCE(u.nombre, ''))), '{}'::jsonb)
       FROM jsonb_each(c.checklist) e LEFT JOIN usuarios_autorizados u ON u.email = e.value->>'por') AS checklist
  FROM contratistas c
  WHERE proyecto_id = ${projectId} AND (${id}::bigint IS NULL OR contratista_id = ${id}::bigint)
  ORDER BY numero ASC
` as unknown as Promise<any[]>;

const fetchCuentas = (sql: SqlClient, projectId: number, id: number | null = null) => sql`
  SELECT cc.cuenta_id AS id, cc.contratista_id AS "contratistaId", cc.numero, TO_CHAR(cc.periodo, 'YYYY-MM') AS periodo, cc.estado,
    TO_CHAR(cc.fecha_recepcion, 'YYYY-MM-DD') AS "fechaRecepcion",
    TO_CHAR(cc.fecha_devolucion, 'YYYY-MM-DD') AS "fechaDevolucion",
    cc.motivo_devolucion AS "motivoDevolucion",
    TO_CHAR(cc.fecha_recepcion_corregida, 'YYYY-MM-DD') AS "fechaRecepcionCorregida",
    TO_CHAR(cc.fecha_aprobacion_ejecucion, 'YYYY-MM-DD') AS "fechaAprobacionEjecucion",
    TO_CHAR(cc.fecha_aprobacion_juridica, 'YYYY-MM-DD') AS "fechaAprobacionJuridica",
    TO_CHAR(cc.fecha_envio_pago, 'YYYY-MM-DD') AS "fechaEnvioPago",
    cc.observaciones
  FROM cuentas_cobro cc JOIN contratistas c ON c.contratista_id = cc.contratista_id
  WHERE c.proyecto_id = ${projectId} AND (${id}::bigint IS NULL OR cc.cuenta_id = ${id}::bigint)
  ORDER BY cc.periodo DESC
` as unknown as Promise<any[]>;

async function projectOfContratista(sql: SqlClient, id: number): Promise<number> {
  const [row] = (await sql`SELECT proyecto_id AS "projectId" FROM contratistas WHERE contratista_id = ${id}`) as any[];
  if (!row) throw new HttpError(404, 'Contratista no encontrado.');
  return Number(row.projectId);
}

async function projectOfCuenta(sql: SqlClient, id: number): Promise<number> {
  const [row] = (await sql`
    SELECT c.proyecto_id AS "projectId" FROM cuentas_cobro cc
    JOIN contratistas c ON c.contratista_id = cc.contratista_id WHERE cc.cuenta_id = ${id}
  `) as any[];
  if (!row) throw new HttpError(404, 'Cuenta de cobro no encontrada.');
  return Number(row.projectId);
}

export async function handleContratacion(
  request: VercelRequest,
  response: VercelResponse,
  sql: SqlClient,
  kind: ContratacionKind,
) {
  const ok = (data: unknown, status = 200) => response.status(status).json({ data, meta: {}, errors: [] });

  try {
    const esArl = (KINDS_ARL as readonly string[]).includes(kind);
    const level = await getModuleLevelRequest(request, sql, esArl ? 'arl' : 'contratacion');
    if (level === 'none') throw new HttpError(403, esArl ? 'No tienes acceso a la sección ARL.' : 'No tienes acceso a Contratación.');
    const isWrite = request.method !== 'GET';
    // En la sección ARL cada operación revisa su propio permiso (más abajo).
    if (isWrite && level !== 'edit' && !esArl) throw new HttpError(403, 'No tienes permiso de edición en Contratación.');
    const user = isWrite || esArl ? await getSessionUser(request, sql) : null;
    if (request.method === 'DELETE' && !user?.isAdmin) {
      throw new HttpError(403, 'Solo un administrador puede eliminar.');
    }
    const autor = user?.email ?? null; // queda en el historial de la cuenta

    const accessibleIds = await getAccessibleProjectIds(request, sql);
    const assertAccess = (projectId: number) => {
      if (accessibleIds !== 'all' && !accessibleIds.includes(projectId)) {
        throw new HttpError(403, 'No tienes acceso a ese proyecto.');
      }
    };
    // Además del acceso, la ventana tiene que estar activa en el proyecto.
    const assertProject = async (projectId: number) => {
      assertAccess(projectId);
      const [row] = (await sql`SELECT 1 AS active FROM contratacion_proyectos WHERE proyecto_id = ${projectId}`) as any[];
      if (!row) throw new HttpError(409, 'Contratación no está activada en este proyecto.');
    };

    const body = request.body ?? {};
    const data = body.data ?? {};

    if (kind === 'contratacionProyectos') {
      if (request.method === 'GET') {
        const rows = (await sql`SELECT proyecto_id AS id FROM contratacion_proyectos`) as any[];
        const ids = rows.map((row) => Number(row.id)).filter((id) => accessibleIds === 'all' || accessibleIds.includes(id));
        return ok(ids.map(String));
      }
      if (request.method === 'PATCH') {
        const user = await getSessionUser(request, sql);
        if (!user?.isAdmin) throw new HttpError(403, 'Solo un administrador puede activar Contratación en un proyecto.');
        const projectId = parseId(data.projectId, 'El proyecto');
        if (data.active) {
          await sql`INSERT INTO contratacion_proyectos (proyecto_id, activado_por) VALUES (${projectId}, ${user.email}) ON CONFLICT DO NOTHING`;
        } else {
          await sql`DELETE FROM contratacion_proyectos WHERE proyecto_id = ${projectId}`;
        }
        return ok({ projectId: String(projectId), active: Boolean(data.active) });
      }
    }

    if (kind === 'contratacion' && request.method === 'GET') {
      const projectId = parseId(request.query.projectId, 'El proyecto');
      await assertProject(projectId);
      const [contratistas, cuentas, devoluciones, observaciones] = await Promise.all([
        fetchContratistas(sql, projectId), fetchCuentas(sql, projectId), fetchDevoluciones(sql, projectId), fetchObservacionesPendientes(sql, projectId),
      ]);
      return ok(contratistas.map((c) => ({
        ...mapContratista(c),
        observacionesPendientes: observaciones.filter((o) => o.contratistaId === String(c.id)).map(({ contratistaId, ...o }) => o),
        cuentas: cuentas.filter((cuenta) => String(cuenta.contratistaId) === String(c.id)).map((cuenta) => ({
          ...mapCuenta(cuenta),
          devoluciones: devoluciones.filter((d) => String(d.cuentaId) === String(cuenta.id)).map(({ cuentaId, ...d }) => d),
        })),
      })));
    }

    if (kind === 'contratista') {
      if (request.method === 'POST') {
        const projectId = parseId(data.projectId, 'El proyecto');
        await assertProject(projectId);
        const c = parseContratista(data);
        validarFechasContrato(c);
        await assertContratoLibre(sql, projectId, c.numeroContrato, null);
        const [row] = (await sql`
          INSERT INTO contratistas (proyecto_id, numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio, eps,
            fecha_expedicion_cedula, honorarios_mensuales,
            fecha_solicitud_documentos, documentos_completos, fecha_solicitud_juridica, fecha_recepcion_contrato, numero_contrato, fecha_inicio,
            fecha_fin, fecha_liquidacion, motivo_liquidacion, observaciones, carpeta_drive, datos_arl)
          SELECT ${projectId}::bigint, COALESCE(MAX(numero), 0) + 1, ${c.nombres}, ${c.apellidos}, ${c.cedula}, ${c.celular}, ${c.celular2},
            ${c.cargo}, ${c.municipio}, ${c.eps}, ${c.fechaExpedicionCedula}::date, ${c.honorarios}::numeric, ${c.fechaSolicitudDocumentos}::date, ${c.documentosCompletos},
            ${c.fechaSolicitudJuridica}::date, ${c.fechaRecepcionContrato}::date, ${c.numeroContrato}, ${c.fechaInicio}::date,
            ${c.fechaFin}::date, ${c.fechaLiquidacion}::date, ${c.motivoLiquidacion}, ${c.observaciones}, ${c.carpetaDrive}, ${JSON.stringify(c.datosArl)}::jsonb
          FROM contratistas WHERE proyecto_id = ${projectId}::bigint
          RETURNING contratista_id AS id
        `) as any[];
        const contratistaId = Number(row.id);
        // Si la creación trajo una observación de texto libre, queda como la
        // primera de su lista (de ahí en más, las observaciones van por
        // contratistaObservacion).
        if (c.observaciones) await sql`INSERT INTO contratista_observaciones (contratista_id, texto, autor_email) VALUES (${contratistaId}, ${c.observaciones}, ${autor})`;
        await registrarContrato(sql, autor, contratistaId, 'Contrato creado', cambiosDeContrato(null, c));
        return ok({ id: String(row.id) }, 201);
      }
      if (request.method === 'PATCH') {
        const id = parseId(body.id, 'El contratista');
        const projectId = await projectOfContratista(sql, id);
        await assertProject(projectId);
        // Cambios parciales: lo que no viene en data conserva su valor. Las
        // observaciones van por contratistaObservacion: aquí no se tocan.
        const [current] = await fetchContratistas(sql, projectId, id);
        const c = parseContratista({ ...current, ...data, observaciones: current.observaciones });
        validarFechasContrato(c);
        await assertContratoLibre(sql, projectId, c.numeroContrato, id);
        await sql`
          UPDATE contratistas SET nombres = ${c.nombres}, apellidos = ${c.apellidos}, cedula = ${c.cedula}, celular = ${c.celular},
            celular2 = ${c.celular2}, cargo = ${c.cargo}, municipio = ${c.municipio}, eps = ${c.eps},
            fecha_expedicion_cedula = ${c.fechaExpedicionCedula}::date, honorarios_mensuales = ${c.honorarios}::numeric,
            fecha_solicitud_documentos = ${c.fechaSolicitudDocumentos}::date, documentos_completos = ${c.documentosCompletos},
            fecha_solicitud_juridica = ${c.fechaSolicitudJuridica}::date, fecha_recepcion_contrato = ${c.fechaRecepcionContrato}::date,
            numero_contrato = ${c.numeroContrato}, fecha_inicio = ${c.fechaInicio}::date,
            fecha_fin = ${c.fechaFin}::date, fecha_liquidacion = ${c.fechaLiquidacion}::date, motivo_liquidacion = ${c.motivoLiquidacion},
            observaciones = ${c.observaciones}, carpeta_drive = ${c.carpetaDrive}, datos_arl = ${JSON.stringify(c.datosArl)}::jsonb, updated_at = NOW()
          WHERE contratista_id = ${id}
        `;
        // Si cambiaron las fechas del contrato (prórroga, terminación
        // anticipada...), queda en el historial con el motivo que haya escrito.
        const cambiosContrato = cambiosDeContrato(current, c);
        await registrarContrato(sql, autor, id, text(body.motivoCambioFechas), cambiosContrato);
        return ok({ id: String(id) });
      }
      if (request.method === 'DELETE') {
        const id = parseId(request.query.id, 'El contratista');
        await assertProject(await projectOfContratista(sql, id));
        await sql`DELETE FROM contratistas WHERE contratista_id = ${id}`;
        return ok({ id: String(id) });
      }
    }

    if (kind === 'contratacionCuenta') {
      if (request.method === 'POST') {
        const contratistaId = parseId(data.contratistaId, 'El contratista');
        await assertProject(await projectOfContratista(sql, contratistaId));
        const periodo = parsePeriodo(data.periodo);
        await assertSinPendientesAntes(sql, contratistaId, periodo);
        const c = parseCuentaCompleta(data);
        const [row] = (await sql`
          INSERT INTO cuentas_cobro (contratista_id, numero, periodo, estado, fecha_recepcion, fecha_devolucion, motivo_devolucion,
            fecha_recepcion_corregida, fecha_aprobacion_ejecucion, fecha_aprobacion_juridica, fecha_envio_pago, observaciones)
          SELECT ${contratistaId}::bigint, COALESCE(MAX(numero), 0) + 1, ${periodo}::date, ${c.estado}, ${c.fechaRecepcion}::date,
            ${c.fechaDevolucion}::date, ${c.motivoDevolucion}, ${c.fechaRecepcionCorregida}::date, ${c.fechaAprobacionEjecucion}::date,
            ${c.fechaAprobacionJuridica}::date, ${c.fechaEnvioPago}::date, ${c.observaciones}
          FROM cuentas_cobro WHERE contratista_id = ${contratistaId}::bigint
          RETURNING cuenta_id AS id
        `) as any[];
        const cuentaId = Number(row.id);
        if (c.observaciones) await sql`INSERT INTO cuenta_cobro_observaciones (cuenta_id, texto, autor_email) VALUES (${cuentaId}, ${c.observaciones}, ${autor})`;
        const projectId = await projectOfContratista(sql, contratistaId);
        await asegurarDevoluciones(sql, projectId, autor);
        const [nueva] = await fetchCuentas(sql, projectId, cuentaId);
        await registrar(sql, autor, [{ cuentaId, accion: 'creada', cambios: cambiosDeCuenta(null, nueva) }]);
        return ok({ id: String(row.id) }, 201);
      }
      if (request.method === 'PATCH') {
        const id = parseId(body.id, 'La cuenta');
        const projectId = await projectOfCuenta(sql, id);
        await assertProject(projectId);
        const [current] = await fetchCuentas(sql, projectId, id);
        // Las observaciones van por contratacionObservacion: aquí no se tocan.
        const merged = { ...current, ...data, observaciones: current.observaciones };
        const periodo = parsePeriodo(merged.periodo);
        const c = parseCuentaCompleta(merged);
        const devoluciones = (await sql`
          SELECT numero, TO_CHAR(fecha_recepcion_corregida, 'YYYY-MM-DD') AS corregida
          FROM cuenta_cobro_devoluciones WHERE cuenta_id = ${id} ORDER BY numero
        `) as any[];
        const ultima = devoluciones.at(-1) ?? null;
        const nuevaDevolucion = data.nuevaDevolucion === true || data.nuevaDevolucion === '1';
        const conDevolucion = Boolean(c.fechaDevolucion || c.motivoDevolucion || c.fechaRecepcionCorregida);
        // Una devolución nueva solo cuando la anterior ya volvió corregida, y
        // con fecha posterior: así la secuencia queda estable.
        if (nuevaDevolucion) {
          if (ultima && !ultima.corregida) {
            throw new HttpError(400, `La devolución No. ${ultima.numero} aún no tiene fecha de recepción corregida. Regístrala antes de una nueva devolución.`);
          }
          if (!c.fechaDevolucion || !c.motivoDevolucion) throw new HttpError(400, 'La nueva devolución necesita fecha y motivo.');
          if (ultima && c.fechaDevolucion < ultima.corregida) {
            throw new HttpError(400, `La nueva devolución no puede ser anterior a la recepción corregida de la devolución No. ${ultima.numero} (${ultima.corregida.split('-').reverse().join('/')}).`);
          }
        }
        await sql`
          UPDATE cuentas_cobro SET periodo = ${periodo}::date, estado = ${c.estado}, fecha_recepcion = ${c.fechaRecepcion}::date,
            fecha_devolucion = ${c.fechaDevolucion}::date, motivo_devolucion = ${c.motivoDevolucion},
            fecha_recepcion_corregida = ${c.fechaRecepcionCorregida}::date, fecha_aprobacion_ejecucion = ${c.fechaAprobacionEjecucion}::date,
            fecha_aprobacion_juridica = ${c.fechaAprobacionJuridica}::date,
            fecha_envio_pago = ${c.fechaEnvioPago}::date, observaciones = ${c.observaciones}, updated_at = NOW()
          WHERE cuenta_id = ${id}
        `;
        let detalle = '';
        let antes: any = current;
        if (nuevaDevolucion) {
          const numero = (ultima?.numero ?? 0) + 1;
          await sql`
            INSERT INTO cuenta_cobro_devoluciones (cuenta_id, numero, fecha_devolucion, motivo, fecha_recepcion_corregida, creada_por)
            VALUES (${id}, ${numero}, ${c.fechaDevolucion}::date, ${c.motivoDevolucion}, ${c.fechaRecepcionCorregida}::date, ${autor})
          `;
          detalle = `Nueva devolución No. ${numero}`;
          antes = { ...current, fechaDevolucion: null, motivoDevolucion: null, fechaRecepcionCorregida: null };
        } else if (conDevolucion) {
          // Los campos de la cuenta son los de su última devolución.
          await sql`
            INSERT INTO cuenta_cobro_devoluciones (cuenta_id, numero, fecha_devolucion, motivo, fecha_recepcion_corregida, creada_por)
            VALUES (${id}, ${ultima?.numero ?? 1}, ${c.fechaDevolucion}::date, ${c.motivoDevolucion}, ${c.fechaRecepcionCorregida}::date, ${autor})
            ON CONFLICT (cuenta_id, numero) DO UPDATE SET fecha_devolucion = EXCLUDED.fecha_devolucion, motivo = EXCLUDED.motivo,
              fecha_recepcion_corregida = EXCLUDED.fecha_recepcion_corregida
          `;
          if (devoluciones.length > 1) detalle = `Devolución No. ${ultima.numero}`;
        } else if (ultima) {
          // Se quitó la devolución en curso: vuelve a verse la anterior.
          await sql`DELETE FROM cuenta_cobro_devoluciones WHERE cuenta_id = ${id} AND numero = ${ultima.numero}`;
          detalle = `Quitó la devolución No. ${ultima.numero}`;
        }
        await sincronizarDevolucion(sql, id);
        const [despues] = await fetchCuentas(sql, projectId, id);
        const cambios = cambiosDeCuenta(antes, despues);
        if (cambios.length > 0 || detalle) await registrar(sql, autor, [{ cuentaId: id, accion: 'editada', detalle, cambios }]);
        return ok({ id: String(id) });
      }
      if (request.method === 'DELETE') {
        const id = parseId(request.query.id, 'La cuenta');
        await assertProject(await projectOfCuenta(sql, id));
        await sql`DELETE FROM cuentas_cobro WHERE cuenta_id = ${id}`;
        return ok({ id: String(id) });
      }
    }

    // Hoja de Google Sheets vinculada al proyecto: GET trae el enlace
    // guardado; POST la lee y, si sirve, guarda el enlace.
    if (kind === 'contratacionHoja') {
      const projectId = parseId(request.method === 'GET' ? request.query.projectId : data.projectId, 'El proyecto');
      await assertProject(projectId);
      if (request.method === 'GET') {
        const [row] = (await sql`SELECT url, nombre FROM contratacion_hojas WHERE proyecto_id = ${projectId}`) as any[];
        return ok(row ?? null);
      }
      if (request.method === 'POST') {
        const user = await getSessionUser(request, sql);
        const hoja = await leerHojaDeGoogle(readSheetsToken(request), user?.email ?? '', text(data.url));
        await sql`
          INSERT INTO contratacion_hojas (proyecto_id, url, nombre) VALUES (${projectId}, ${hoja.url}, ${hoja.nombre})
          ON CONFLICT (proyecto_id) DO UPDATE SET url = EXCLUDED.url, nombre = EXCLUDED.nombre, leida_en = NOW()
        `;
        return ok(hoja);
      }
    }

    // Checklist del contratista: se marca o desmarca un punto a la vez.
    if (kind === 'contratacionChecklist' && request.method === 'PATCH') {
      const id = parseId(data.contratistaId, 'El contratista');
      const item = String(data.item ?? '');
      if (!CHECKLIST_CONTRATISTA.some((punto) => punto.key === item)) throw new HttpError(400, 'Ese punto no está en el checklist.');
      await assertProject(await projectOfContratista(sql, id));
      await (data.hecho
        ? sql`
            UPDATE contratistas SET updated_at = NOW(), checklist = checklist || jsonb_build_object(${item}::text,
              jsonb_build_object('por', ${autor}::text, 'en', TO_CHAR(NOW() AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD')))
            WHERE contratista_id = ${id}`
        : sql`UPDATE contratistas SET updated_at = NOW(), checklist = checklist - ${item}::text WHERE contratista_id = ${id}`);
      return ok({ id: String(id), item, hecho: Boolean(data.hecho) });
    }

    // Devoluciones de una cuenta, una por una (ver devolucionesDeCuenta).
    if (kind === 'contratacionDevolucion') {
      const cuentaId = parseId(request.method === 'DELETE' ? request.query.cuentaId : data.cuentaId, 'La cuenta');
      await assertProject(await projectOfCuenta(sql, cuentaId));
      return ok(await devolucionesDeCuenta(sql, request.method, cuentaId, request.method === 'DELETE' ? request.query : data, autor), request.method === 'POST' ? 201 : 200);
    }

    // Observaciones (varias por cuenta) e historial de cambios.
    if (kind === 'contratacionObservacion' || kind === 'contratacionHistorial') {
      if (kind === 'contratacionObservacion' && request.method === 'DELETE') {
        const id = parseId(request.query.id, 'La observación');
        const [obs] = (await sql`SELECT cuenta_id, texto FROM cuenta_cobro_observaciones WHERE observacion_id = ${id}`) as any[];
        if (!obs) throw new HttpError(404, 'Esa observación ya no existe.');
        const cuentaId = Number(obs.cuenta_id);
        await assertProject(await projectOfCuenta(sql, cuentaId));
        await sql`DELETE FROM cuenta_cobro_observaciones WHERE observacion_id = ${id}`;
        await sincronizarObservaciones(sql, cuentaId);
        await registrar(sql, autor, [{ cuentaId, accion: 'observacion_eliminada', detalle: obs.texto }]);
        return ok(await fetchBitacora(sql, cuentaId));
      }
      const cuentaId = parseId(request.method === 'GET' ? request.query.cuentaId : data.cuentaId, 'La cuenta');
      await assertProject(await projectOfCuenta(sql, cuentaId));
      if (kind === 'contratacionObservacion' && request.method === 'POST') {
        const texto = text(data.texto);
        if (!texto) throw new HttpError(400, 'Escribe la observación.');
        if (texto.length > 2000) throw new HttpError(400, 'La observación no puede pasar de 2.000 caracteres.');
        await sql`INSERT INTO cuenta_cobro_observaciones (cuenta_id, texto, autor_email) VALUES (${cuentaId}, ${texto}, ${autor})`;
        await sincronizarObservaciones(sql, cuentaId);
        await registrar(sql, autor, [{ cuentaId, accion: 'observacion', detalle: texto }]);
        return ok(await fetchBitacora(sql, cuentaId), 201);
      }
      if (kind === 'contratacionHistorial' && request.method === 'GET') return ok(await fetchBitacora(sql, cuentaId));
      throw new HttpError(405, 'Operación no soportada.');
    }

    // Historial de fechas del contrato de un contratista (prórrogas, ajustes
    // de inicio, terminación anticipada). Eliminar una entrada ya exige
    // administrador por el chequeo de DELETE más arriba en este handler.
    if (kind === 'contratistaHistorial') {
      if (request.method === 'GET') {
        const id = parseId(request.query.contratistaId, 'El contratista');
        await assertProject(await projectOfContratista(sql, id));
        return ok(await fetchHistorialContrato(sql, id));
      }
      if (request.method === 'DELETE') {
        const id = parseId(request.query.id, 'La entrada del historial');
        const [row] = (await sql`SELECT contratista_id AS "contratistaId" FROM contratista_historial WHERE historial_id = ${id}`) as any[];
        if (!row) throw new HttpError(404, 'Esa entrada ya no existe.');
        const contratistaId = Number(row.contratistaId);
        await assertProject(await projectOfContratista(sql, contratistaId));
        await sql`DELETE FROM contratista_historial WHERE historial_id = ${id}`;
        return ok(await fetchHistorialContrato(sql, contratistaId));
      }
      throw new HttpError(405, 'Operación no soportada.');
    }

    // Observaciones sobre el proceso de contratación de la persona, cada una
    // con su subsanación (una por observación) y, si aplica, los puntos del
    // checklist de documentos a los que se refiere, con su propia nota.
    // Eliminar una exige administrador (mismo chequeo de DELETE).
    if (kind === 'contratistaObservacion') {
      if (request.method === 'DELETE') {
        const id = parseId(request.query.id, 'La observación');
        const [row] = (await sql`SELECT contratista_id AS "contratistaId" FROM contratista_observaciones WHERE observacion_id = ${id}`) as any[];
        if (!row) throw new HttpError(404, 'Esa observación ya no existe.');
        const contratistaId = Number(row.contratistaId);
        await assertProject(await projectOfContratista(sql, contratistaId));
        await sql`DELETE FROM contratista_observaciones WHERE observacion_id = ${id}`;
        await sincronizarObservacionesContrato(sql, contratistaId);
        return ok(await fetchObservacionesContrato(sql, contratistaId));
      }
      if (request.method === 'GET') {
        const id = parseId(request.query.contratistaId, 'El contratista');
        await assertProject(await projectOfContratista(sql, id));
        return ok(await fetchObservacionesContrato(sql, id));
      }
      if (request.method === 'POST') {
        const contratistaId = parseId(data.contratistaId, 'El contratista');
        await assertProject(await projectOfContratista(sql, contratistaId));
        const texto = text(data.texto);
        if (!texto) throw new HttpError(400, 'Escribe la observación.');
        if (texto.length > 2000) throw new HttpError(400, 'La observación no puede pasar de 2.000 caracteres.');
        const documentos = parseDocumentosObservados(data.documentos);
        await sql`
          INSERT INTO contratista_observaciones (contratista_id, texto, documentos, autor_email)
          VALUES (${contratistaId}, ${texto}, ${JSON.stringify(documentos)}::jsonb, ${autor})
        `;
        await sincronizarObservacionesContrato(sql, contratistaId);
        return ok(await fetchObservacionesContrato(sql, contratistaId), 201);
      }
      if (request.method === 'PATCH') {
        const id = parseId(data.observacionId, 'La observación');
        const [row] = (await sql`SELECT contratista_id AS "contratistaId" FROM contratista_observaciones WHERE observacion_id = ${id}`) as any[];
        if (!row) throw new HttpError(404, 'Esa observación ya no existe.');
        const contratistaId = Number(row.contratistaId);
        await assertProject(await projectOfContratista(sql, contratistaId));
        // Subsanación general y, si la observación señaló documentos, una
        // por cada documento (se guarda junto a su nota, en `documentos`).
        const subsanacion = text(data.subsanacion);
        if (subsanacion.length > 2000) throw new HttpError(400, 'La subsanación no puede pasar de 2.000 caracteres.');
        const [actual] = (await sql`SELECT documentos FROM contratista_observaciones WHERE observacion_id = ${id}`) as any[];
        const porDocumento = new Map<string, string>(
          (Array.isArray(data.documentos) ? data.documentos : []).map((item: any) => [text(item?.key), text(item?.subsanacion)] as [string, string]),
        );
        const documentos = (Array.isArray(actual?.documentos) ? actual.documentos : []).map((doc: any) => {
          const individual = porDocumento.get(String(doc?.key ?? '')) ?? '';
          if (individual.length > 1000) throw new HttpError(400, `La subsanación de «${doc.label}» no puede pasar de 1.000 caracteres.`);
          return individual ? { ...doc, subsanacion: individual } : doc;
        });
        if (!subsanacion && !documentos.some((doc: any) => doc.subsanacion)) throw new HttpError(400, 'Escribe la subsanación.');
        await sql`
          UPDATE contratista_observaciones
          SET subsanacion_texto = ${subsanacion}, documentos = ${JSON.stringify(documentos)}::jsonb,
            subsanacion_autor_email = ${autor}, subsanada_en = NOW()
          WHERE observacion_id = ${id}
        `;
        await sincronizarObservacionesContrato(sql, contratistaId);
        return ok(await fetchObservacionesContrato(sql, contratistaId));
      }
      throw new HttpError(405, 'Operación no soportada.');
    }

    // ---------------------------------------------------------------- ARL
    // Permisos: arl (ver = ver pendientes; editar = llenar datos que faltan) y
    // arl_afiliacion (editar = descargar la plantilla y confirmar
    // afiliaciones). Las empresas contratantes solo las edita un administrador.
    const nivelArl = async (modulo: 'arl' | 'arl_afiliacion') => getModuleLevelRequest(request, sql, modulo);
    const exigirArl = async (modulo: 'arl' | 'arl_afiliacion', que: string) => {
      if ((await nivelArl(modulo)) !== 'edit') throw new HttpError(403, `No tienes permiso para ${que}.`);
    };

    if (kind === 'contratacionArl') {
      const projectId = parseId(request.method === 'GET' ? request.query.projectId : data.projectId, 'El proyecto');
      await assertProject(projectId);
      if (request.method === 'PATCH') {
        await exigirArl('arl', 'llenar los datos de la ARL');
        const cargo = claveCargo(text(data.cargo));
        if (!cargo) throw new HttpError(400, 'El cargo es obligatorio.');
        const codigo = text(data.codigo).replace(/\D/g, '');
        if (!codigo) {
          await sql`DELETE FROM contratacion_ocupaciones WHERE proyecto_id = ${projectId} AND cargo = ${cargo}`;
        } else {
          if (!/^\d{3,4}$/.test(codigo)) throw new HttpError(400, 'El código de ocupación tiene 3 o 4 dígitos.');
          await sql`
            INSERT INTO contratacion_ocupaciones (proyecto_id, cargo, codigo, actualizado_por)
            VALUES (${projectId}, ${cargo}, ${codigo}, ${autor})
            ON CONFLICT (proyecto_id, cargo) DO UPDATE SET codigo = EXCLUDED.codigo, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = NOW()
          `;
        }
      } else if (request.method !== 'GET') {
        throw new HttpError(405, 'Operación no soportada.');
      }
      const ocupaciones = (await sql`SELECT cargo, codigo FROM contratacion_ocupaciones WHERE proyecto_id = ${projectId} ORDER BY cargo`) as any[];
      // Afiliaciones descargadas que esperan la confirmación de Positiva.
      const porConfirmar = (await sql`
        SELECT a.afiliacion_id::text AS id, a.contratista_id::text AS "contratistaId", a.empresa_nombre AS "empresaNombre", a.descargada_en AS "descargadaEn"
        FROM arl_afiliaciones a JOIN contratistas c ON c.contratista_id = a.contratista_id
        WHERE c.proyecto_id = ${projectId} AND a.estado = 'Descargada'
        ORDER BY a.descargada_en DESC
      `) as any[];
      return ok({ empresas: await fetchEmpresasArl(sql), ocupaciones, porConfirmar });
    }

    if (kind === 'arlEmpresa') {
      if (request.method === 'GET') return ok(await fetchEmpresasArl(sql));
      if (!user?.isAdmin) throw new HttpError(403, 'Solo un administrador puede editar las empresas contratantes.');
      if (request.method === 'POST' || request.method === 'PATCH') {
        const empresa = parseEmpresaArl(data);
        const { nombre, activa, ...config } = empresa;
        if (request.method === 'POST') {
          await sql`INSERT INTO arl_empresas (nombre, config, activa, actualizado_por) VALUES (${nombre}, ${JSON.stringify(config)}::jsonb, ${activa}, ${autor})`;
        } else {
          const id = parseId(body.id, 'La empresa');
          const cambiadas = (await sql`
            UPDATE arl_empresas SET nombre = ${nombre}, config = ${JSON.stringify(config)}::jsonb, activa = ${activa}, actualizado_por = ${autor}, actualizado_en = NOW()
            WHERE empresa_id = ${id} RETURNING empresa_id
          `) as any[];
          if (!cambiadas.length) throw new HttpError(404, 'Esa empresa ya no existe.');
        }
        return ok(await fetchEmpresasArl(sql), request.method === 'POST' ? 201 : 200);
      }
      throw new HttpError(405, 'Operación no soportada.');
    }

    // Un dato de la persona que falta para la plantilla, desde la sección ARL
    // (con el permiso arl, sin necesitar el de edición de Contratación).
    if (kind === 'contratacionArlCampo' && request.method === 'PATCH') {
      await exigirArl('arl', 'llenar los datos de la ARL');
      const id = parseId(body.id, 'El contratista');
      const projectId = await projectOfContratista(sql, id);
      await assertProject(projectId);
      const PERMITIDOS = ['cedula', 'nombres', 'apellidos', 'celular', 'eps', 'municipio', 'fechaInicio', 'fechaFin', 'honorarios',
        'tipoDocumento', 'fechaNacimiento', 'sexo', 'correo', 'direccion', 'municipioResidencia', 'afp', 'actividadEconomica'];
      const cambios = Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => PERMITIDOS.includes(key)));
      if (!Object.keys(cambios).length) throw new HttpError(400, 'No hay datos para guardar.');
      const [current] = await fetchContratistas(sql, projectId, id);
      const c = parseContratista({ ...current, ...cambios, observaciones: current.observaciones });
      validarFechasContrato(c);
      await sql`
        UPDATE contratistas SET nombres = ${c.nombres}, apellidos = ${c.apellidos}, cedula = ${c.cedula}, celular = ${c.celular},
          eps = ${c.eps}, municipio = ${c.municipio}, honorarios_mensuales = ${c.honorarios}::numeric,
          fecha_inicio = ${c.fechaInicio}::date, fecha_fin = ${c.fechaFin}::date,
          datos_arl = ${JSON.stringify(c.datosArl)}::jsonb, updated_at = NOW()
        WHERE contratista_id = ${id}
      `;
      await registrarContrato(sql, autor, id, 'Cambio desde la sección ARL', cambiosDeContrato(current, c));
      const [actualizado] = await fetchContratistas(sql, projectId, id);
      return ok(mapContratista(actualizado));
    }

    // Subsanar desde la sección ARL una observación de la ARL (las demás se
    // subsanan en la ficha, con permiso de Contratación).
    if (kind === 'contratacionNovedadArl' && request.method === 'PATCH') {
      await exigirArl('arl', 'subsanar observaciones de la ARL');
      const id = parseId(data.observacionId, 'La observación');
      const [row] = (await sql`
        SELECT contratista_id AS "contratistaId", texto, documentos, subsanada_en IS NOT NULL AS subsanada
        FROM contratista_observaciones WHERE observacion_id = ${id}
      `) as any[];
      if (!row) throw new HttpError(404, 'Esa observación ya no existe.');
      const contratistaId = Number(row.contratistaId);
      await assertProject(await projectOfContratista(sql, contratistaId));
      if (!esObservacionArl({ texto: row.texto, documentos: Array.isArray(row.documentos) ? row.documentos : [] })) throw new HttpError(400, 'Esa observación no es de la ARL.');
      const subsanacion = text(data.subsanacion);
      if (!subsanacion) throw new HttpError(400, 'Escribe qué se corrigió.');
      if (subsanacion.length > 2000) throw new HttpError(400, 'La subsanación no puede pasar de 2.000 caracteres.');
      const cerradas = (await sql`
        UPDATE contratista_observaciones SET subsanacion_texto = ${subsanacion}, subsanacion_autor_email = ${autor}, subsanada_en = NOW()
        WHERE observacion_id = ${id} AND subsanada_en IS NULL RETURNING observacion_id
      `) as any[];
      if (!cerradas.length) throw new HttpError(409, 'Esa observación ya estaba subsanada.');
      await sincronizarObservacionesContrato(sql, contratistaId);
      return ok({ id: String(id) });
    }

    // Novedades de la plantilla ARL: a quien le falta algo se le deja una
    // observación (o se actualiza la que ya tenía pendiente); a quien ya no le
    // falta nada se le da por subsanada. Va con la descarga.
    if (kind === 'contratacionNovedadArl' && request.method === 'POST') {
      await exigirArl('arl_afiliacion', 'descargar la plantilla de la ARL');
      const projectId = parseId(data.projectId, 'El proyecto');
      await assertProject(projectId);
      const novedades = (Array.isArray(data.novedades) ? data.novedades : [])
        .map((n: any) => ({ id: Number(n?.contratistaId), texto: text(n?.texto) }))
        .filter((n: { id: number; texto: string }) => Number.isInteger(n.id) && n.id > 0 && n.texto.startsWith(PREFIJO_NOVEDAD_ARL));
      const completos = (Array.isArray(data.completos) ? data.completos : []).map(Number).filter((id: number) => Number.isInteger(id) && id > 0);
      const ids = [...new Set([...novedades.map((n: { id: number }) => n.id), ...completos])];
      const propios = ids.length
        ? ((await sql`SELECT contratista_id AS id FROM contratistas WHERE proyecto_id = ${projectId} AND contratista_id = ANY(${ids}::bigint[])`) as any[]).map((r) => Number(r.id))
        : [];
      if (propios.length !== ids.length) throw new HttpError(400, 'Alguna persona no es de este proyecto.');
      const prefijo = `${PREFIJO_NOVEDAD_ARL}%`;
      let creadas = 0;
      let actualizadas = 0;
      let subsanadas = 0;
      for (const n of novedades) {
        const [pendiente] = (await sql`
          SELECT observacion_id AS id, texto FROM contratista_observaciones
          WHERE contratista_id = ${n.id} AND subsanada_en IS NULL AND texto LIKE ${prefijo}
          ORDER BY creada_en DESC LIMIT 1
        `) as any[];
        if (!pendiente) {
          await sql`INSERT INTO contratista_observaciones (contratista_id, texto, autor_email) VALUES (${n.id}, ${n.texto}, ${autor})`;
          creadas += 1;
        } else if (pendiente.texto !== n.texto) {
          await sql`UPDATE contratista_observaciones SET texto = ${n.texto} WHERE observacion_id = ${pendiente.id}`;
          actualizadas += 1;
        } else continue;
        await sincronizarObservacionesContrato(sql, n.id);
      }
      for (const id of completos) {
        const cerradas = (await sql`
          UPDATE contratista_observaciones
          SET subsanacion_texto = ${SUBSANACION_NOVEDAD_ARL}, subsanacion_autor_email = ${autor}, subsanada_en = NOW()
          WHERE contratista_id = ${id} AND subsanada_en IS NULL AND texto LIKE ${prefijo}
          RETURNING observacion_id
        `) as any[];
        if (cerradas.length) {
          subsanadas += cerradas.length;
          await sincronizarObservacionesContrato(sql, id);
        }
      }
      return ok({ creadas, actualizadas, subsanadas });
    }

    // Historial de afiliaciones de una persona; al descargar se registran
    // como "Descargada" y luego se confirman (eso marca la ARL en el
    // checklist) o se anulan.
    if (kind === 'arlAfiliacion') {
      if (request.method === 'GET') {
        const id = parseId(request.query.contratistaId, 'El contratista');
        await assertProject(await projectOfContratista(sql, id));
        return ok(await fetchAfiliaciones(sql, id));
      }
      await exigirArl('arl_afiliacion', 'registrar afiliaciones a la ARL');
      if (request.method === 'POST') {
        const projectId = parseId(data.projectId, 'El proyecto');
        await assertProject(projectId);
        const empresaId = parseId(data.empresaId, 'La empresa');
        const [empresa] = (await fetchEmpresasArl(sql)).filter((e) => e.id === String(empresaId));
        if (!empresa || !empresa.activa) throw new HttpError(400, 'Esa empresa no está activa.');
        const personas = (Array.isArray(data.personas) ? data.personas : [])
          .map((p: any) => ({ id: Number(p?.contratistaId), actividad: text(p?.actividadEconomica) }))
          .filter((p: { id: number }) => Number.isInteger(p.id) && p.id > 0);
        const ids = personas.map((p: { id: number }) => p.id);
        const propios = ids.length
          ? ((await sql`SELECT contratista_id AS id FROM contratistas WHERE proyecto_id = ${projectId} AND contratista_id = ANY(${ids}::bigint[])`) as any[])
          : [];
        if (propios.length !== ids.length) throw new HttpError(400, 'Alguna persona no es de este proyecto.');
        for (const p of personas) {
          // Una descarga repetida con la misma empresa no duplica la afiliación abierta.
          const abiertas = (await sql`
            UPDATE arl_afiliaciones SET descargada_en = NOW(), descargada_por = ${autor}, actividad_economica = ${p.actividad}
            WHERE contratista_id = ${p.id} AND empresa_id = ${empresaId} AND estado = 'Descargada' RETURNING afiliacion_id
          `) as any[];
          if (!abiertas.length) {
            await sql`
              INSERT INTO arl_afiliaciones (contratista_id, empresa_id, empresa_nombre, nit, actividad_economica, descargada_por)
              VALUES (${p.id}, ${empresaId}, ${empresa.nombre}, ${empresa.nit}, ${p.actividad}, ${autor})
            `;
          }
        }
        return ok({ registradas: personas.length }, 201);
      }
      if (request.method === 'PATCH') {
        const id = parseId(data.afiliacionId, 'La afiliación');
        const estado = text(data.estado);
        // "Devuelta" no es un estado guardado: la afiliación sigue esperando a
        // Positiva y el motivo queda como observación por subsanar.
        const motivo = text(data.motivo);
        if (estado === 'Devuelta' && !motivo) throw new HttpError(400, 'Escribe las observaciones de Positiva.');
        if (motivo.length > 1900) throw new HttpError(400, 'Las observaciones no pueden pasar de 1.900 caracteres.');
        if (estado !== 'Confirmada' && estado !== 'Anulada' && estado !== 'Devuelta') throw new HttpError(400, 'Estado de afiliación no válido.');
        const [row] = (await sql`SELECT contratista_id AS "contratistaId", estado FROM arl_afiliaciones WHERE afiliacion_id = ${id}`) as any[];
        if (!row) throw new HttpError(404, 'Esa afiliación ya no existe.');
        const contratistaId = Number(row.contratistaId);
        await assertProject(await projectOfContratista(sql, contratistaId));
        if (row.estado !== 'Descargada') throw new HttpError(409, `Esa afiliación ya está ${String(row.estado).toLowerCase()}.`);
        if (estado === 'Confirmada') {
          await sql`UPDATE arl_afiliaciones SET estado = 'Confirmada', confirmada_por = ${autor}, confirmada_en = NOW() WHERE afiliacion_id = ${id}`;
          await sql`
            UPDATE contratistas SET updated_at = NOW(), checklist = checklist || jsonb_build_object('arl',
              jsonb_build_object('por', ${autor}::text, 'en', TO_CHAR(NOW() AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD')))
            WHERE contratista_id = ${contratistaId}
          `;
        } else if (estado === 'Devuelta') {
          await sql`
            INSERT INTO contratista_observaciones (contratista_id, texto, documentos, autor_email)
            VALUES (${contratistaId}, ${`${PREFIJO_DEVOLUCION_ARL} ${motivo}`}, ${JSON.stringify([{ ...DOCUMENTO_ARL, nota: '' }])}::jsonb, ${autor})
          `;
          await sincronizarObservacionesContrato(sql, contratistaId);
        } else {
          await sql`UPDATE arl_afiliaciones SET estado = 'Anulada' WHERE afiliacion_id = ${id}`;
        }
        return ok(await fetchAfiliaciones(sql, contratistaId));
      }
      throw new HttpError(405, 'Operación no soportada.');
    }

    // Certificado de aportes de un contratista para un mes puntual, traído
    // en vivo desde el portal del operador de PILA y subido directo a la
    // carpeta de Drive ya vinculada a esa cuenta de cobro (no se descarga al
    // navegador): ver contratacion-certificados.ts. Asopagos y Aportes en
    // Línea quedan como enlace manual (ver CertificadoAportes.tsx). Es POST
    // porque sube un archivo (efecto secundario), no una simple lectura.
    if (kind === 'contratacionCertificado' && request.method === 'POST') {
      const contratistaId = parseId(data.contratistaId, 'El contratista');
      const cuentaId = parseId(data.cuentaId, 'La cuenta de cobro');
      const [contratista] = await fetchContratistas(sql, await projectOfContratista(sql, contratistaId), contratistaId);
      await assertProject(Number(contratista.projectId));
      const [deLaCuenta] = (await sql`SELECT 1 FROM cuentas_cobro WHERE cuenta_id = ${cuentaId} AND contratista_id = ${contratistaId}`) as any[];
      if (!deLaCuenta) throw new HttpError(400, 'Esa cuenta de cobro no es de este contratista.');
      const portal = text(data.portal);
      const mes = parseId(data.mes, 'El mes');
      const anio = parseId(data.anio, 'El año');
      if (mes < 1 || mes > 12) throw new HttpError(400, 'El mes no es válido.');
      if (!NOMBRE_PORTAL[portal]) throw new HttpError(400, 'Portal no soportado.');
      // Sin cédula o EPS en la ficha, se usan las de la planilla ya leída de
      // esta cuenta (igual que en la pantalla). El código de la EPS de la
      // planilla se usa siempre: es con lo que se busca la EPS en ACH SOI.
      const deLaPlanilla = await datosDeLaPlanilla(sql, cuentaId);
      const cedula = String(contratista.cedula || deLaPlanilla.cedula || '').replace(/\D/g, '');
      if (!cedula) throw new HttpError(400, 'Esta persona no tiene número de cédula registrado (pestaña Datos del contratista) y no se pudo leer de la planilla.');
      const [vinculo] = (await sql`
        SELECT drive_id AS "driveId", es_carpeta AS "esCarpeta" FROM cuenta_cobro_drive WHERE cuenta_id = ${cuentaId}
      `) as any[];
      if (!vinculo || !vinculo.esCarpeta) {
        throw new HttpError(400, 'Esta cuenta no tiene una carpeta de Drive vinculada (pestaña Documentos) -- vincúlala antes de subir el certificado.');
      }
      const nombreArchivo = nombreCertificado(portal, cedula, anio, mes);
      const subir = async (contenido: Buffer, detalle: string) => {
        const { token } = await cuentaDeGoogleConectada(sql, request);
        const subido = await guardarEnCarpeta(token, vinculo.driveId, nombreArchivo, contenido);
        await registrar(sql, autor, [{ cuentaId, accion: 'documentos', detalle: `${detalle}: «${nombreArchivo}»` }]);
        return ok({ nombreArchivo, enlace: subido.webViewLink, reemplazado: subido.reemplazado });
      };

      // El PDF lo descargó la persona -- sola (ACH SOI, con el userscript
      // soi-certificado-autofill.user.js que manda el PDF aquí, ver
      // recibirCertificado en CertificadoAportes.tsx) o a mano (Aportes en
      // Línea y Asopagos tienen captcha: no hay forma de automatizar la
      // descarga, así que la persona la adjunta desde la app).
      if (data.archivoBase64 !== undefined) {
        const contenido = Buffer.from(String(data.archivoBase64), 'base64');
        if (contenido.length > MAX_CERTIFICADO) throw new HttpError(413, 'El certificado pesa más de 3 MB.');
        if (contenido.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(400, 'Eso no es un PDF.');
        return await subir(contenido, `Subió a Drive el certificado de aportes descargado de ${NOMBRE_PORTAL[portal]}`);
      }

      // Consulta desde el servidor: solo para ACH SOI (hoy la bloquea, ver
      // contratacion-certificados.ts); los otros dos portales tienen captcha
      // y solo se pueden adjuntar a mano (ver arriba).
      if (portal !== 'soi') {
        throw new HttpError(400, `${NOMBRE_PORTAL[portal]} no se puede consultar desde el servidor: descarga el PDF en el portal y adjúntalo aquí.`);
      }
      const eps = deLaPlanilla.eps || contratista.eps;
      if (!eps && !deLaPlanilla.epsCodigo) throw new HttpError(400, 'Esta persona no tiene EPS registrada (pestaña Datos del contratista) y no se pudo leer de la planilla.');
      try {
        const { contenido } = await descargarCertificadoSOI({ tipoDocumento: 'Cédula de ciudadanía', numeroDocumento: cedula, eps: String(eps || ''), epsCodigo: deLaPlanilla.epsCodigo, mes, anio });
        return await subir(contenido, 'Subió a Drive el certificado de aportes de ACH SOI');
      } catch (certError) {
        if (certError instanceof CertificadoError) {
          return response.status(502).json({ data: null, meta: { enlaceManual: certError.enlaceManual }, errors: [certError.message] });
        }
        throw certError;
      }
    }

    // Documentos de Drive de una cuenta de cobro (ver documentosDeCuenta).
    if (kind === 'contratacionDocumentos' || kind === 'contratacionArchivo') {
      const cuentaId = parseId(request.method === 'GET' ? request.query.cuentaId : data.cuentaId, 'La cuenta');
      await assertProject(await projectOfCuenta(sql, cuentaId));
      return await documentosDeCuenta(request, response, sql, kind, cuentaId, data, autor);
    }

    // Cédula, RUT, certificación bancaria... los generales del contratista
    // (viven en su carpeta, no en la de ninguna cuenta en particular): para
    // verlos desde su ficha, sin tener que entrar a una cuenta.
    if (kind === 'contratistaDocumentosGenerales' && request.method === 'GET') {
      const contratistaId = parseId(request.query.contratistaId, 'El contratista');
      await assertProject(await projectOfContratista(sql, contratistaId));
      const fileId = text(request.query.fileId);
      if (fileId) return ok({ texto: await textoDocumentoGeneral(sql, contratistaId, fileId) });
      return ok(await fetchDocumentosGenerales(sql, contratistaId));
    }

    // Leer (o releer) la carpeta de Drive del contratista -- para quien
    // todavía no tiene ninguna cuenta vinculada, que si no se queda sin
    // forma de traer sus generales a Documentos generales.
    if (kind === 'contratistaDocumentosGenerales' && request.method === 'POST' && data.contratistaId !== undefined) {
      const contratistaId = parseId(data.contratistaId, 'El contratista');
      await assertProject(await projectOfContratista(sql, contratistaId));
      const { token, email } = await cuentaDeGoogleConectada(sql, request);
      await leerCarpetaDelContratista(sql, contratistaId, token, email, Date.now());
      return ok(await fetchDocumentosGenerales(sql, contratistaId));
    }

    // Lo mismo, pero para todos los contratistas del proyecto que tengan
    // carpeta_drive de una vez -- así no hay que abrir la ficha de cada uno
    // (p. ej. los recién asignados en un backfill). Presupuesto de tiempo
    // compartido entre todos: si no alcanza a todos, la pantalla repite la
    // petición con continuar=true hasta que listo sea true.
    if (kind === 'contratistaDocumentosGenerales' && request.method === 'POST' && data.contratistaId === undefined) {
      const projectId = parseId(data.projectId, 'El proyecto');
      await assertProject(projectId);
      const { token, email } = await cuentaDeGoogleConectada(sql, request);
      const pendientes = (await sql`
        SELECT contratista_id AS id FROM contratistas
        WHERE proyecto_id = ${projectId} AND carpeta_drive <> '' ORDER BY contratista_id
      `) as any[];
      const inicio = Date.now();
      let procesados = 0;
      for (const { id } of pendientes) {
        await leerCarpetaDelContratista(sql, Number(id), token, email, inicio);
        procesados += 1;
        if (Date.now() - inicio > PRESUPUESTO_LECTURA_MS) break;
      }
      return ok({ total: pendientes.length, procesados, listo: procesados === pendientes.length });
    }

    // Verlo (igual que contratacionArchivo, pero validado contra los
    // generales del contratista en vez de los de una cuenta).
    if (kind === 'contratistaDocumentoArchivo' && request.method === 'GET') {
      const contratistaId = parseId(request.query.contratistaId, 'El contratista');
      await assertProject(await projectOfContratista(sql, contratistaId));
      const fileId = text(request.query.fileId);
      if (!(await existeDocumentoGeneral(sql, contratistaId, fileId))) {
        throw new HttpError(404, 'Ese documento ya no está en la carpeta del contratista.');
      }
      const { token } = await cuentaDeGoogleConectada(sql, request);
      try {
        const archivo = await metadatos(token, fileId);
        const { tipo, contenido } = await descargarParaVer(token, archivo);
        response.setHeader('Content-Type', tipo);
        response.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(archivo.name)}`);
        response.setHeader('Cache-Control', 'private, max-age=300');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.setHeader('Content-Security-Policy', 'sandbox');
        return response.status(200).send(contenido);
      } catch (error) {
        if (error instanceof DriveError && (error.status === 413 || error.status === 415)) throw new HttpError(error.status, error.message);
        errorDeEnlace(error, '');
      }
    }

    // Importación de la plantilla. Agrega a quien falta y, a quien ya existe,
    // solo le completa los campos vacíos: nunca pisa lo escrito en la app.
    // Con dryRun devuelve el plan sin guardar nada.
    if (kind === 'contratacionImport' && request.method === 'POST') {
      const projectId = parseId(data.projectId, 'El proyecto');
      await assertProject(projectId);
      const rows = Array.isArray(data.rows) ? data.rows : [];
      if (rows.length === 0) throw new HttpError(400, 'No hay filas para importar.');
      if (rows.length > 1000) throw new HttpError(400, 'Se superó el máximo de 1.000 filas.');
      const periodo = rows.some((row: any) => row?.cuenta) ? parsePeriodo(data.periodo) : null;
      const antes = await fetchCuentas(sql, projectId);
      const { entradas, plan } = planificar(rows, await fetchContratistas(sql, projectId), antes, periodo);

      if (!data.dryRun && entradas.length > 0) {
        // Todo en una sola sentencia: o entra completo, o no entra nada. Los
        // CASE repiten la regla de "solo vacíos" sobre el dato vigente, por
        // si alguien lo editó después de la vista previa.
        await sql`
          WITH src AS (
            SELECT * FROM jsonb_to_recordset(${JSON.stringify(entradas)}::jsonb) AS x(
              id BIGINT, numero INTEGER, nombres TEXT, apellidos TEXT, cedula TEXT, celular TEXT, celular2 TEXT, cargo TEXT, municipio TEXT,
              honorarios NUMERIC, "fechaSolicitudDocumentos" DATE, "documentosCompletos" TEXT, "fechaSolicitudJuridica" DATE,
              "fechaRecepcionContrato" DATE, "numeroContrato" TEXT, "fechaInicio" DATE, observaciones TEXT, completar BOOLEAN, cuenta JSONB
            )
          ), ins AS (
            INSERT INTO contratistas (proyecto_id, numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio, honorarios_mensuales,
              fecha_solicitud_documentos, documentos_completos, fecha_solicitud_juridica, fecha_recepcion_contrato, numero_contrato, fecha_inicio, observaciones)
            SELECT ${projectId}::bigint, numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio, honorarios,
              "fechaSolicitudDocumentos", "documentosCompletos", "fechaSolicitudJuridica", "fechaRecepcionContrato", "numeroContrato", "fechaInicio", observaciones
            FROM src WHERE id IS NULL
            RETURNING contratista_id, numero
          ), upd AS (
            UPDATE contratistas c SET
              apellidos = CASE WHEN c.apellidos = '' THEN src.apellidos ELSE c.apellidos END,
              cedula = CASE WHEN c.cedula = '' THEN src.cedula ELSE c.cedula END,
              celular = CASE WHEN c.celular = '' THEN src.celular ELSE c.celular END,
              celular2 = CASE WHEN c.celular2 = '' THEN src.celular2 ELSE c.celular2 END,
              cargo = CASE WHEN c.cargo = '' THEN src.cargo ELSE c.cargo END,
              municipio = CASE WHEN c.municipio = '' THEN src.municipio ELSE c.municipio END,
              honorarios_mensuales = COALESCE(c.honorarios_mensuales, src.honorarios),
              fecha_solicitud_documentos = COALESCE(c.fecha_solicitud_documentos, src."fechaSolicitudDocumentos"),
              documentos_completos = CASE WHEN c.documentos_completos = 'Pendiente' THEN src."documentosCompletos" ELSE c.documentos_completos END,
              fecha_solicitud_juridica = COALESCE(c.fecha_solicitud_juridica, src."fechaSolicitudJuridica"),
              fecha_recepcion_contrato = COALESCE(c.fecha_recepcion_contrato, src."fechaRecepcionContrato"),
              numero_contrato = CASE WHEN c.numero_contrato = '' THEN src."numeroContrato" ELSE c.numero_contrato END,
              fecha_inicio = COALESCE(c.fecha_inicio, src."fechaInicio"),
              observaciones = CASE WHEN c.observaciones = '' THEN src.observaciones ELSE c.observaciones END,
              updated_at = NOW()
            FROM src WHERE src.completar AND c.contratista_id = src.id AND c.proyecto_id = ${projectId}::bigint
          ), destino AS (
            SELECT COALESCE(src.id, ins.contratista_id) AS contratista_id, src.cuenta
            FROM src LEFT JOIN ins ON src.id IS NULL AND ins.numero = src.numero
            WHERE jsonb_typeof(src.cuenta) = 'object'
          )
          INSERT INTO cuentas_cobro AS cc (contratista_id, numero, periodo, estado, fecha_recepcion, fecha_devolucion, motivo_devolucion,
            fecha_recepcion_corregida, fecha_aprobacion_ejecucion, fecha_aprobacion_juridica, fecha_envio_pago, observaciones)
          SELECT d.contratista_id, COALESCE((SELECT MAX(p.numero) FROM cuentas_cobro p WHERE p.contratista_id = d.contratista_id), 0) + 1,
            ${periodo}::date, d.cuenta->>'estado', (d.cuenta->>'fechaRecepcion')::date, (d.cuenta->>'fechaDevolucion')::date,
            d.cuenta->>'motivoDevolucion', (d.cuenta->>'fechaRecepcionCorregida')::date, (d.cuenta->>'fechaAprobacionEjecucion')::date,
            (d.cuenta->>'fechaAprobacionJuridica')::date, (d.cuenta->>'fechaEnvioPago')::date, d.cuenta->>'observaciones'
          FROM destino d
          ON CONFLICT (contratista_id, periodo) DO UPDATE SET
            estado = CASE WHEN cc.estado = 'Pendiente por radicar' THEN EXCLUDED.estado ELSE cc.estado END,
            fecha_recepcion = COALESCE(cc.fecha_recepcion, EXCLUDED.fecha_recepcion),
            fecha_devolucion = COALESCE(cc.fecha_devolucion, EXCLUDED.fecha_devolucion),
            motivo_devolucion = CASE WHEN cc.motivo_devolucion = '' THEN EXCLUDED.motivo_devolucion ELSE cc.motivo_devolucion END,
            fecha_recepcion_corregida = COALESCE(cc.fecha_recepcion_corregida, EXCLUDED.fecha_recepcion_corregida),
            fecha_aprobacion_ejecucion = COALESCE(cc.fecha_aprobacion_ejecucion, EXCLUDED.fecha_aprobacion_ejecucion),
            fecha_aprobacion_juridica = COALESCE(cc.fecha_aprobacion_juridica, EXCLUDED.fecha_aprobacion_juridica),
            fecha_envio_pago = COALESCE(cc.fecha_envio_pago, EXCLUDED.fecha_envio_pago),
            observaciones = CASE WHEN cc.observaciones = '' THEN EXCLUDED.observaciones ELSE cc.observaciones END,
            updated_at = NOW()
        `;
        await asegurarDevoluciones(sql, projectId, autor);
        await registrarImportacion(sql, autor, antes, await fetchCuentas(sql, projectId));
      }
      return ok(plan, data.dryRun ? 200 : 201);
    }

    throw new HttpError(405, 'Operación no soportada.');
  } catch (error) {
    const fail = (status: number, message: string, meta: Record<string, unknown> = {}) => response.status(status).json({ data: null, meta, errors: [message] });
    if (error instanceof HttpError) return fail(error.status, error.message, error.meta);
    const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
    if (code === '42P01') {
      const mensaje = String((error as Error).message);
      const migracion = /contratacion_ocupaciones|arl_empresas|arl_afiliaciones/.test(mensaje) ? '071' : mensaje.includes('contratista_observaciones') ? '068' : mensaje.includes('contratista_historial') ? '066' : mensaje.includes('cuenta_cobro_devoluciones') ? '064' : /cuenta_cobro_(observaciones|historial)/.test(mensaje) ? '063' : mensaje.includes('cuenta_cobro_d') ? '062' : mensaje.includes('contratacion_hojas') ? '061' : '060';
      return fail(503, `Falta ejecutar la migración ${migracion} (Contratación) en la base de datos.`);
    }
    if ((code === '42703' && /datos_arl/.test(String((error as Error).message))) || (code === '42P01' && /contratacion_ocupaciones|arl_empresas|arl_afiliaciones/.test(String((error as Error).message)))) {
      return fail(503, 'Falta ejecutar la migración 071 (Contratación, ARL) en la base de datos.');
    }
    if (code === '42703' && /\beps\b|fecha_expedicion_cedula/.test(String((error as Error).message))) {
      return fail(503, 'Falta ejecutar la migración 069 (Contratación) en la base de datos.');
    }
    if (code === '42703' && /checklist|fecha_fin|fecha_liquidacion|motivo_liquidacion/.test(String((error as Error).message))) {
      return fail(503, 'Falta ejecutar la migración 065 (Contratación) en la base de datos.');
    }
    if (code === '23503') return fail(404, 'El proyecto o el contratista ya no existe.');
    if (code === '23505') {
      if (constraint === 'idx_contratistas_cedula') return fail(409, 'Ya hay una persona con esa cédula en este proyecto.');
      if (constraint === 'cuentas_cobro_contratista_id_periodo_key') return fail(409, 'Esta persona ya tiene una cuenta de cobro para ese mes.');
      return fail(409, 'Otra persona guardó al mismo tiempo. Intenta de nuevo.');
    }
    throw error; // api/catalogs.ts lo registra y responde con el error genérico.
  }
}

// Neon entrega BIGINT y NUMERIC como texto.
function mapContratista(row: any) {
  const { datosArl, ...rest } = row;
  return { ...rest, ...DATOS_ARL_VACIOS, ...(datosArl ?? {}), id: String(row.id), projectId: String(row.projectId), honorarios: row.honorarios === null ? null : Number(row.honorarios) };
}

function mapCuenta(row: any) {
  return { ...row, id: String(row.id), contratistaId: String(row.contratistaId) };
}

// Lee con la cuenta de Google de quien tiene la sesión iniciada. Solo sale de
// aquí lo leído en las columnas de la plantilla: el resto de la hoja (y
// cualquier hoja que no sea la plantilla) nunca llega al navegador.
async function leerHojaDeGoogle(accessToken: string | null, email: string, rawUrl: string): Promise<PlantillaLeida & { url: string; nombre: string }> {
  const match = rawUrl.match(/^https:\/\/(?:docs|drive)\.google\.com\/.*?\/d\/([\w-]{20,})/);
  if (!match) throw new HttpError(400, 'Pega el enlace completo de la hoja (https://docs.google.com/spreadsheets/d/…).');
  const fileId = match[1];
  const gid = rawUrl.match(/[#?&]gid=(\d+)/)?.[1] ?? null;
  const pedirPermiso = () => new HttpError(403, `Para leer la hoja, Google necesita tu permiso con la cuenta ${email}.`, { needsGoogle: true });
  if (!accessToken) throw pedirPermiso();

  try {
    const { title, tabs } = await getSpreadsheetInfo(accessToken, fileId);
    // Primero la pestaña del enlace; si no es la plantilla, las demás.
    const ordered = [...tabs.filter((tab) => tab.id === gid), ...tabs.filter((tab) => tab.id !== gid)].slice(0, 20);
    let plantilla: PlantillaLeida | null = null;
    for (const tab of ordered) {
      plantilla = leerPestana(await getSheetValues(accessToken, fileId, tab.name));
      if (plantilla) break;
    }
    if (!plantilla) throw new HttpError(400, 'Ninguna pestaña de esa hoja tiene las columnas "Nombres" y "Apellidos" de la plantilla.');
    return { ...plantilla, url: `https://docs.google.com/spreadsheets/d/${fileId}/edit${gid ? `#gid=${gid}` : ''}`, nombre: title };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const message = error instanceof Error ? error.message : '';
    if (/invalid authentication|invalid credentials|insufficient authentication|respondió 401/i.test(message)) throw pedirPermiso();
    if (/not supported for this document/i.test(message)) {
      throw new HttpError(400, 'Ese archivo es un Excel guardado en Drive. Ábrelo y usa Archivo > Guardar como Hojas de cálculo de Google, o impórtalo en la pestaña Archivo Excel.');
    }
    if (/does not have permission|entity was not found|respondió 40[34]/i.test(message)) {
      throw new HttpError(400, `Tu cuenta ${email} no puede abrir esa hoja. Pide que la compartan contigo o revisa el enlace.`);
    }
    console.error('No fue posible leer la hoja de Contratación', error);
    throw new HttpError(502, 'Google no permitió leer la hoja en este momento. Intenta de nuevo.');
  }
}

const CAMPOS_PERSONA = COLUMNS.filter((col) => col.group !== 'cuenta' && !['numero', 'nombres'].includes(col.key));
const CAMPOS_CUENTA = COLUMNS.filter((col) => col.group === 'cuenta');

// "Pendiente" y "Pendiente por radicar" son los valores con los que nace cada
// registro, así que cuentan como vacíos.
const esVacio = (key: string, value: unknown) =>
  value === null || value === undefined || value === ''
  || (key === 'documentosCompletos' && value === 'Pendiente')
  || (key === 'estado' && value === 'Pendiente por radicar');

function comparar(campos: typeof COLUMNS, actual: any, nuevo: any) {
  const completa: string[] = [];
  const distintos: string[] = [];
  campos.forEach(({ key, header, type }) => {
    if (esVacio(key, nuevo[key])) return;
    if (esVacio(key, actual[key])) completa.push(header);
    else if (type === 'money' ? Number(actual[key]) !== Number(nuevo[key]) : normalizeText(actual[key]) !== normalizeText(nuevo[key])) distintos.push(header);
  });
  return { completa, distintos };
}

function planificar(rows: any[], contratistas: any[], cuentas: any[], periodo: string | null) {
  const entradas: any[] = [];
  const plan = {
    nuevas: [] as string[],
    completadas: [] as { nombre: string; campos: string[] }[],
    cuentasNuevas: 0,
    cuentasCompletadas: [] as { nombre: string; campos: string[] }[],
    distintos: [] as { nombre: string; campos: string[] }[], // se conservan como están en la app
    omitidas: [] as string[],
  };
  const gente = contratistas.map((c) => ({
    actual: c as any, contrato: claveContrato(c.numeroContrato), cedula: normalizeCedula(c.cedula), name: normalizeName(c.nombres, c.apellidos),
  }));
  const usadas = new Set<any>();
  let nextNumero = contratistas.reduce((max, c) => Math.max(max, Number(c.numero)), 0) + 1;

  rows.forEach((row, index) => {
    const fila = Number(row?.fila) || index + 1;
    let persona: ReturnType<typeof parseContratista>;
    let cuenta: ReturnType<typeof parseCuenta> | null;
    try {
      persona = parseContratista(row);
      cuenta = row?.cuenta ? parseCuenta(row.cuenta) : null;
    } catch (error) {
      if (error instanceof HttpError) throw new HttpError(400, `Fila ${fila}: ${error.message}`);
      throw error;
    }
    const nombre = `${persona.nombres} ${persona.apellidos}`.trim();
    const name = normalizeName(persona.nombres, persona.apellidos);

    // El No. de contrato identifica a la persona. Sin él: misma cédula; o
    // mismo nombre, si a alguno de los dos le falta la cédula.
    const contrato = claveContrato(persona.numeroContrato);
    const porContrato = contrato ? gente.filter((g) => g.contrato === contrato) : [];
    const porCedula = persona.cedula ? gente.filter((g) => g.cedula === persona.cedula) : [];
    const matches = porContrato.length > 0 ? porContrato
      : porCedula.length > 0 ? porCedula : gente.filter((g) => g.name === name && (!g.cedula || !persona.cedula));
    if (matches.length > 1) {
      plan.omitidas.push(`Fila ${fila}, ${nombre}: hay varias personas con ese nombre. Completa la cédula para distinguirlas.`);
      return;
    }
    const match = matches[0];
    if (match && usadas.has(match)) {
      plan.omitidas.push(`Fila ${fila}, ${nombre}: está repetida en la hoja.`);
      return;
    }

    if (!match) {
      const nueva = { actual: null, contrato, cedula: persona.cedula, name };
      gente.push(nueva);
      usadas.add(nueva);
      plan.nuevas.push(nombre);
      if (cuenta) plan.cuentasNuevas += 1;
      entradas.push({ id: null, numero: nextNumero++, ...persona, completar: false, cuenta });
      return;
    }

    usadas.add(match);
    const { completa, distintos } = comparar(CAMPOS_PERSONA, match.actual, persona);
    if (completa.length > 0) plan.completadas.push({ nombre, campos: completa });
    let cuentaAGuardar = cuenta;
    if (cuenta) {
      const actual = cuentas.find((c) => String(c.contratistaId) === String(match.actual.id) && `${c.periodo}-01` === periodo);
      if (!actual) {
        plan.cuentasNuevas += 1;
      } else {
        const cambios = comparar(CAMPOS_CUENTA, actual, cuenta);
        distintos.push(...cambios.distintos);
        if (cambios.completa.length > 0) plan.cuentasCompletadas.push({ nombre, campos: cambios.completa });
        else cuentaAGuardar = null;
      }
    }
    if (distintos.length > 0) plan.distintos.push({ nombre, campos: distintos });
    if (completa.length > 0 || cuentaAGuardar) {
      entradas.push({ id: Number(match.actual.id), numero: null, ...persona, completar: completa.length > 0, cuenta: cuentaAGuardar });
    }
  });
  return { entradas, plan };
}

// ---------------------------------------------------------------------------
// Documentos de Google Drive de una cuenta de cobro.
//
// GET  contratacionDocumentos ?cuentaId          → vínculo y documentos
// GET  contratacionDocumentos ?cuentaId&fileId   → texto reconocido de uno
// POST contratacionDocumentos {cuentaId, url?}   → vincula (url), desvincula
//      (url vacía) o, sin url, vuelve a revisar la carpeta. Lee lo pendiente
//      hasta agotar el tiempo; si queda algo, `pendientes` > 0 y la pantalla
//      vuelve a llamar.
// PATCH contratacionDocumentos {cuentaId, fileId, tipo | releer}
// GET  contratacionArchivo ?cuentaId&fileId      → el archivo (PDF o imagen)

const PRESUPUESTO_LECTURA_MS = 35000;

// Ojo: la cuenta de Google que se usa es la de LA PERSONA QUE HIZO ESTA
// PETICIÓN (su sesión app_session), no "la más reciente conectada por
// cualquiera" -- cada quien conecta su propia cuenta desde Fuentes Drive y
// son independientes entre sí, puede haber varias a la vez.
async function cuentaDeGoogleConectada(sql: SqlClient, request: VercelRequest): Promise<{ token: string; email: string }> {
  const user = await getSessionUser(request, sql);
  if (!user) throw new HttpError(401, 'Tu sesión expiró. Vuelve a iniciar sesión.');
  const [session] = (await sql`
    SELECT token_json, google_email FROM google_drive_sessions
    WHERE expires_at > NOW() AND app_user_email = ${user.email} ORDER BY created_at DESC LIMIT 1
  `) as any[];
  if (!session) throw new HttpError(409, 'Tu usuario no tiene una cuenta de Google conectada. Conéctala desde Fuentes Drive.');
  try {
    return { token: await getDriveAccessToken(session.token_json), email: String(session.google_email ?? '') };
  } catch (error) {
    throw new HttpError(409, error instanceof Error ? error.message : 'La cuenta de Google conectada ya no es válida.');
  }
}

// Los generales (cédula, RUT, certificación bancaria...) pueden venir de dos
// lados: duplicados en cada cuenta vinculada a la misma carpeta padre (ver
// revisarCarpeta) o, si el contratista todavía no tiene ninguna cuenta,
// leídos directamente de su carpeta_drive (ver revisarCarpetaContratista).
// Si el mismo archivo aparece en los dos lados se prefiere el vinculado a
// una cuenta (más completo: tiene cedula_encontrada). cuentaId sale null
// cuando viene del segundo lado -- ahí se abre con contratistaId, no con
// cuentaId (ver contratistaDocumentoArchivo).
const fetchDocumentosGenerales = async (sql: SqlClient, contratistaId: number) => {
  const rows = (await sql`
    SELECT DISTINCT ON ("fileId") * FROM (
      SELECT d.cuenta_id AS "cuentaId", d.file_id AS "fileId", d.nombre, d.mime_type AS "mimeType", d.tamano, d.enlace,
        COALESCE(d.tipo_manual, d.tipo) AS tipo, (d.tipo_manual IS NOT NULL) AS manual, (d.tipo IS NOT NULL) AS leido, d.error,
        d.leido_en AS "leidoEn", 1 AS prioridad
      FROM cuenta_cobro_documentos d
      JOIN cuentas_cobro cc ON cc.cuenta_id = d.cuenta_id
      WHERE cc.contratista_id = ${contratistaId} AND d.general = TRUE
      UNION ALL
      SELECT NULL AS "cuentaId", d.file_id AS "fileId", d.nombre, d.mime_type AS "mimeType", d.tamano, d.enlace,
        COALESCE(d.tipo_manual, d.tipo) AS tipo, (d.tipo_manual IS NOT NULL) AS manual, (d.tipo IS NOT NULL) AS leido, d.error,
        d.leido_en AS "leidoEn", 2 AS prioridad
      FROM contratista_drive_documentos d
      WHERE d.contratista_id = ${contratistaId}
    ) todo
    ORDER BY "fileId", prioridad, "leidoEn" DESC NULLS LAST
  `) as any[];
  return rows
    .map((row) => ({
      cuentaId: row.cuentaId === null ? null : String(row.cuentaId),
      fileId: row.fileId as string,
      nombre: row.nombre as string,
      mimeType: row.mimeType as string,
      tamano: row.tamano === null ? null : Number(row.tamano),
      enlace: row.enlace as string,
      tipo: row.tipo as string | null,
      manual: Boolean(row.manual),
      leido: Boolean(row.leido),
      error: row.error as string,
      sePuedeVer: sePuedeVer(row.mimeType),
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};

// Para "Ver texto reconocido" de un documento general: puede estar en
// cualquiera de los dos lados de fetchDocumentosGenerales.
async function textoDocumentoGeneral(sql: SqlClient, contratistaId: number, fileId: string): Promise<string> {
  const [row] = (await sql`
    SELECT d.texto FROM cuenta_cobro_documentos d JOIN cuentas_cobro cc ON cc.cuenta_id = d.cuenta_id
    WHERE cc.contratista_id = ${contratistaId} AND d.file_id = ${fileId} AND d.general = TRUE
    UNION ALL
    SELECT texto FROM contratista_drive_documentos WHERE contratista_id = ${contratistaId} AND file_id = ${fileId}
    LIMIT 1
  `) as any[];
  if (!row) throw new HttpError(404, 'Ese documento ya no está disponible.');
  return row.texto as string;
}

// Para abrirlo (contratistaDocumentoArchivo): solo hace falta confirmar que
// el archivo es, en efecto, uno de los generales de este contratista.
async function existeDocumentoGeneral(sql: SqlClient, contratistaId: number, fileId: string): Promise<boolean> {
  const [row] = (await sql`
    SELECT 1 FROM cuenta_cobro_documentos d JOIN cuentas_cobro cc ON cc.cuenta_id = d.cuenta_id
    WHERE cc.contratista_id = ${contratistaId} AND d.file_id = ${fileId} AND d.general = TRUE
    UNION ALL
    SELECT 1 FROM contratista_drive_documentos WHERE contratista_id = ${contratistaId} AND file_id = ${fileId}
    LIMIT 1
  `) as any[];
  return Boolean(row);
}

// Lista (o releer) la carpeta de Drive del contratista -- solo lo suelto
// directamente ahí (cédula, RUT, certificación bancaria): nivel=2 evita
// bajar a sus subcarpetas "Cuenta #N", que ya se leen por su propia cuenta.
async function revisarCarpetaContratista(sql: SqlClient, contratistaId: number, folderId: string, token: string, email: string) {
  const archivos = await listarArchivos(token, folderId, 2).catch((error) => errorDeEnlace(error, email));
  const existentes = new Map(((await sql`SELECT file_id, modificado FROM contratista_drive_documentos WHERE contratista_id = ${contratistaId}`) as any[])
    .map((row) => [row.file_id as string, row.modificado as string]));
  for (const a of archivos) {
    const tamano = a.size ? Number(a.size) : null;
    const modificado = a.modifiedTime ?? '';
    if (!existentes.has(a.id)) {
      await sql`
        INSERT INTO contratista_drive_documentos (contratista_id, file_id, nombre, mime_type, tamano, modificado, enlace)
        VALUES (${contratistaId}, ${a.id}, ${a.name}, ${a.mimeType}, ${tamano}, ${modificado}, ${a.webViewLink ?? ''})
        ON CONFLICT DO NOTHING
      `;
    } else if (existentes.get(a.id) !== modificado) {
      await sql`
        UPDATE contratista_drive_documentos SET nombre = ${a.name}, mime_type = ${a.mimeType}, tamano = ${tamano}, modificado = ${modificado},
          enlace = ${a.webViewLink ?? ''}, tipo = NULL, texto = '', error = '', leido_en = NULL
        WHERE contratista_id = ${contratistaId} AND file_id = ${a.id}
      `;
    }
  }
  const vigentes = new Set(archivos.map((a) => a.id));
  for (const fileId of existentes.keys()) {
    if (!vigentes.has(fileId)) await sql`DELETE FROM contratista_drive_documentos WHERE contratista_id = ${contratistaId} AND file_id = ${fileId}`;
  }
}

async function leerPendientesContratista(sql: SqlClient, contratistaId: number, token: string, inicio: number) {
  const pendientes = (await sql`
    SELECT file_id, nombre, mime_type FROM contratista_drive_documentos WHERE contratista_id = ${contratistaId} AND tipo IS NULL ORDER BY nombre
  `) as any[];
  for (const doc of pendientes) {
    if (Date.now() - inicio > PRESUPUESTO_LECTURA_MS) break;
    try {
      if (!sePuedeLeer(doc.mime_type)) throw new DriveError(415, 'Este formato no se puede leer. Súbelo como PDF o imagen.');
      const texto = await extraerTexto(token, { id: doc.file_id, name: doc.nombre, mimeType: doc.mime_type });
      await sql`
        UPDATE contratista_drive_documentos SET tipo = ${texto ? clasificarDocumento(texto, doc.nombre) : SIN_IDENTIFICAR}, texto = ${texto},
          error = ${texto ? '' : 'Google no encontró texto en el archivo.'}, leido_en = NOW()
        WHERE contratista_id = ${contratistaId} AND file_id = ${doc.file_id}
      `;
    } catch (error) {
      if (error instanceof DriveError && error.status === 401) errorDeEnlace(error, '');
      await sql`
        UPDATE contratista_drive_documentos SET tipo = ${SIN_IDENTIFICAR}, texto = '', error = ${mensajeDeLectura(error)}, leido_en = NOW()
        WHERE contratista_id = ${contratistaId} AND file_id = ${doc.file_id}
      `;
    }
  }
}

// Cuentas de este contratista cuya carpeta vinculada (carpeta_padre_id, ver
// vincularSubcarpetas) es la misma que folderId: sus generales ya se leen
// por ese lado (ver revisarCarpeta), así que leerlos también en
// contratista_drive_documentos sería duplicar la llamada a Drive y el
// documento (fetchDocumentosGenerales ya prioriza el de la cuenta, pero no
// hay razón para gastar presupuesto de OCR dos veces en lo mismo).
async function cuentasConMismaCarpeta(sql: SqlClient, contratistaId: number, folderId: string): Promise<number[]> {
  const rows = (await sql`
    SELECT cc.cuenta_id AS "cuentaId" FROM cuenta_cobro_drive d
    JOIN cuentas_cobro cc ON cc.cuenta_id = d.cuenta_id
    WHERE cc.contratista_id = ${contratistaId} AND d.carpeta_padre_id = ${folderId}
  `) as any[];
  return rows.map((r) => Number(r.cuentaId));
}

// Punto de entrada único para leer la carpeta_drive de un contratista: si
// ya hay una cuenta vinculada a esa misma carpeta, se refresca por ahí (y se
// limpia lo que haya quedado de una lectura directa anterior); si no, se lee
// directo en contratista_drive_documentos.
async function leerCarpetaDelContratista(sql: SqlClient, contratistaId: number, token: string, email: string, inicio: number) {
  const [persona] = (await sql`SELECT carpeta_drive AS "carpetaDrive" FROM contratistas WHERE contratista_id = ${contratistaId}`) as any[];
  const folderId = idDeEnlaceDrive(persona?.carpetaDrive ?? '');
  if (!folderId) throw new HttpError(400, 'Este contratista no tiene una carpeta de Drive vinculada.');
  const cuentasPropias = await cuentasConMismaCarpeta(sql, contratistaId, folderId);
  if (cuentasPropias.length) {
    await sql`DELETE FROM contratista_drive_documentos WHERE contratista_id = ${contratistaId}`;
    for (const otraCuentaId of cuentasPropias) {
      await revisarCarpeta(sql, otraCuentaId, token, email);
      await leerPendientes(sql, otraCuentaId, token, inicio);
    }
  } else {
    await revisarCarpetaContratista(sql, contratistaId, folderId, token, email);
    await leerPendientesContratista(sql, contratistaId, token, inicio);
  }
}

const fetchDocumentos = async (sql: SqlClient, cuentaId: number) => {
  const [vinculo] = (await sql`
    SELECT url, nombre, es_carpeta AS "esCarpeta", TO_CHAR(revisada_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS "revisadaEn"
    FROM cuenta_cobro_drive WHERE cuenta_id = ${cuentaId}
  `) as any[];
  const rows = (await sql`
    SELECT file_id AS "fileId", nombre, mime_type AS "mimeType", tamano, enlace, tipo AS "tipoOcr", tipo_manual AS "tipoManual",
      cedula_encontrada AS "cedulaEncontrada", error, texto, LEFT(texto, 300) AS extracto, general
    FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId} ORDER BY general DESC, nombre
  `) as any[];
  const [cuenta] = (await sql`
    SELECT TO_CHAR(cc.periodo, 'YYYY-MM-DD') AS periodo, c.eps, c.honorarios_mensuales AS honorarios,
      TO_CHAR(c.fecha_inicio, 'YYYY-MM-DD') AS "fechaInicio", TO_CHAR(c.fecha_fin, 'YYYY-MM-DD') AS "fechaFin"
    FROM cuentas_cobro cc JOIN contratistas c ON c.contratista_id = cc.contratista_id
    WHERE cc.cuenta_id = ${cuentaId}
  `) as any[];
  // Lo ya leído se vuelve a clasificar con las reglas vigentes (el texto del
  // OCR está guardado): así una mejora de las reglas corrige también las
  // cuentas viejas, sin volver a pasar los archivos por OCR.
  for (const row of rows) {
    if (row.tipoOcr === null || !row.texto) continue;
    const actual = clasificarDocumento(row.texto, row.nombre);
    if (actual === row.tipoOcr) continue;
    row.tipoOcr = actual;
    await sql`UPDATE cuenta_cobro_documentos SET tipo = ${actual} WHERE cuenta_id = ${cuentaId} AND file_id = ${row.fileId}`;
  }
  const documentos = rows.map((row) => {
    const tipo = row.tipoManual ?? row.tipoOcr;
    // La planilla (y el certificado de aportes) se revisan frente a la cuenta:
    // operador, si está pagada, período y EPS (ver revisarPlanilla).
    const revision = TIPOS_DE_APORTES.includes(tipo) && row.texto
      ? revisarPlanilla(row.texto, { periodo: cuenta?.periodo ?? null, epsPersona: cuenta?.eps || null })
      : null;
    // Y el IBC pagado frente al que exige el contrato (ver contratacion-ibc.ts).
    const ibc = revision && cuenta
      ? revisarIbc(row.texto, { honorarios: cuenta.honorarios, periodoCuenta: cuenta.periodo, fechaInicio: cuenta.fechaInicio, fechaFin: cuenta.fechaFin })
      : null;
    return {
      fileId: row.fileId,
      nombre: row.nombre,
      mimeType: row.mimeType,
      tamano: row.tamano === null ? null : Number(row.tamano),
      enlace: row.enlace,
      tipo,
      tipoOcr: row.tipoOcr,
      manual: row.tipoManual !== null,
      leido: row.tipoOcr !== null,
      cedulaEncontrada: row.cedulaEncontrada,
      error: row.error,
      extracto: row.extracto,
      operadorPlanilla: revision?.operador ?? null,
      periodoPlanilla: revision?.periodo ?? null,
      epsPlanilla: revision?.eps ?? null,
      cedulaPlanilla: revision?.cedula ?? null,
      epsSoiPlanilla: revision?.epsSoi ?? null,
      epsCodigoPlanilla: revision?.epsCodigo ?? null,
      clasePlanilla: revision?.clase ?? null,
      alertas: [...(revision?.alertas ?? []), ...(ibc?.estado === 'corregir' ? [ibc.motivo] : [])],
      ibc,
      sePuedeVer: sePuedeVer(row.mimeType),
      general: row.general,
    };
  });
  return { vinculo: vinculo ?? null, documentos, planilla: resumenPlanilla(documentos), ibc: resumenIbc(documentos), pendientes: documentos.filter((doc) => !doc.leido).length };
};

const TIPOS_DE_APORTES: (string | null)[] = ['Planilla de seguridad social', 'Certificado de aportes'];

const MAX_CERTIFICADO = 3 * 1024 * 1024;

const nombreCertificado = (portal: string, cedula: string, anio: number, mes: number) => `certificado-${portal}-${cedula}-${anio}-${String(mes).padStart(2, '0')}.pdf`;
const NOMBRE_PORTAL: Record<string, string> = { soi: 'ACH SOI', aportesenlinea: 'Aportes en Línea', asopagos: 'Asopagos' };

async function datosDeLaPlanilla(sql: SqlClient, cuentaId: number): Promise<{ eps: string | null; cedula: string | null; epsCodigo: string | null }> {
  const rows = (await sql`
    SELECT texto FROM cuenta_cobro_documentos
    WHERE cuenta_id = ${cuentaId} AND COALESCE(tipo_manual, tipo) = 'Planilla de seguridad social' AND texto <> ''
  `) as any[];
  const unico = (valores: (string | null)[]) => {
    const distintos = [...new Set(valores.filter(Boolean))];
    return distintos.length === 1 ? distintos[0] : null;
  };
  return {
    eps: unico(rows.map((row) => epsDePlanilla(row.texto))),
    cedula: unico(rows.map((row) => cedulaDePlanilla(row.texto))),
    epsCodigo: unico(rows.map((row) => codigoEpsDePlanilla(row.texto))),
  };
}

// Lo que la planilla de la cuenta dice para pedir el certificado de aportes:
// operador, período de salud, EPS y cédula -- solo si todas las planillas coinciden
// (si no, no se adivina). Cuentan las pagadas; si solo hay la liquidación
// sin pagar, igual sirve para saber operador, período y EPS.
function resumenPlanilla(documentos: { tipo: string | null; clasePlanilla: string | null; operadorPlanilla: string | null; periodoPlanilla: string | null; epsPlanilla: string | null; cedulaPlanilla: string | null; epsSoiPlanilla: string | null; epsCodigoPlanilla: string | null }[]) {
  const todas = documentos.filter((doc) => doc.tipo === 'Planilla de seguridad social');
  const pagadas = todas.filter((doc) => doc.clasePlanilla !== 'liquidacion');
  const planillas = pagadas.length ? pagadas : todas;
  if (!planillas.length) return null;
  const comun = (valores: (string | null)[]) => {
    const distintos = [...new Set(valores.filter(Boolean))];
    return distintos.length === 1 ? distintos[0] : null;
  };
  return {
    operador: comun(planillas.map((doc) => doc.operadorPlanilla)),
    periodo: comun(planillas.map((doc) => doc.periodoPlanilla)),
    eps: comun(planillas.map((doc) => doc.epsPlanilla)),
    cedula: comun(planillas.map((doc) => doc.cedulaPlanilla)),
    epsSoi: comun(planillas.map((doc) => doc.epsSoiPlanilla)),
    epsCodigo: comun(planillas.map((doc) => doc.epsCodigoPlanilla)),
  };
}

function errorDeEnlace(error: unknown, email: string): never {
  if (error instanceof DriveError && [403, 404].includes(error.status)) {
    throw new HttpError(400, `La cuenta de Google conectada${email ? ` (${email})` : ''} no puede abrir ese enlace. Compártelo con ella o revisa el enlace.`);
  }
  if (error instanceof DriveError && error.status === 401) {
    throw new HttpError(409, 'La conexión con la cuenta de Google ya no es válida. Vuelve a conectarla desde Fuentes Drive.');
  }
  throw error;
}

// "Cuenta #1", "Cuenta 1", "Cuenta No. 1"... el número de la cuenta de cobro
// que corresponde a esa subcarpeta, o null si el nombre no tiene esa forma.
const RE_SUBCARPETA_CUENTA = /^cuenta\b[^\d]{0,8}(\d{1,3})\b/i;
function numeroDeSubcarpeta(nombre: string): number | null {
  const m = nombre.trim().match(RE_SUBCARPETA_CUENTA);
  return m ? Number(m[1]) : null;
}

// Si lo que se pegó es la carpeta del contratista -- con una subcarpeta por
// cuenta de cobro, nombradas "Cuenta #1", "Cuenta #2"... -- vincula cada
// subcarpeta con la cuenta cuyo número coincida, en vez de mezclar los
// documentos de todas las cuentas en una sola (que es lo que haría
// listarArchivos al bajar por las subcarpetas). Devuelve los cuentaId que
// quedaron vinculados así, o null si la carpeta no tiene subcarpetas con ese
// nombre (no es la carpeta de un contratista, sino la de una sola cuenta).
async function vincularSubcarpetas(
  sql: SqlClient, cuentaId: number, token: string, carpeta: ArchivoDrive, quien: string, autor: string | null,
): Promise<number[] | null> {
  const hijos = await listDriveChildren(token, carpeta.id);
  const subcarpetas = hijos
    .filter((h) => h.mimeType === 'application/vnd.google-apps.folder')
    .map((h) => ({ ...h, numero: numeroDeSubcarpeta(h.name) }))
    .filter((h): h is typeof h & { numero: number } => h.numero !== null);
  if (!subcarpetas.length) return null;

  const [fila] = (await sql`SELECT contratista_id AS "contratistaId" FROM cuentas_cobro WHERE cuenta_id = ${cuentaId}`) as any[];
  if (!fila) return null;
  const cuentas = (await sql`SELECT cuenta_id AS id, numero FROM cuentas_cobro WHERE contratista_id = ${fila.contratistaId}`) as any[];

  const vinculadas: number[] = [];
  for (const sub of subcarpetas) {
    const cuenta = cuentas.find((c: any) => Number(c.numero) === sub.numero);
    if (!cuenta) continue;
    const id = Number(cuenta.id);
    const [actual] = (await sql`SELECT drive_id, carpeta_padre_id AS "carpetaPadreId" FROM cuenta_cobro_drive WHERE cuenta_id = ${id}`) as any[];
    // Si ya apuntaba a esta misma subcarpeta Y ya tenía guardada esta carpeta
    // padre, no hay nada que cambiar. Pero si solo cambió la carpeta padre
    // (p. ej. una cuenta vinculada antes de que existiera esta columna), sí
    // hay que actualizar -- si no, carpeta_padre_id se queda en NULL para
    // siempre, aunque se vuelva a pegar el mismo enlace una y otra vez.
    if (actual?.drive_id === sub.id && actual?.carpetaPadreId === carpeta.id) { vinculadas.push(id); continue; }
    if (actual && actual.drive_id !== sub.id) await sql`DELETE FROM cuenta_cobro_documentos WHERE cuenta_id = ${id}`;
    await sql`
      INSERT INTO cuenta_cobro_drive (cuenta_id, url, drive_id, es_carpeta, nombre, vinculada_por, carpeta_padre_id)
      VALUES (${id}, ${`https://drive.google.com/drive/folders/${sub.id}`}, ${sub.id}, TRUE, ${sub.name}, ${quien}, ${carpeta.id})
      ON CONFLICT (cuenta_id) DO UPDATE SET url = EXCLUDED.url, drive_id = EXCLUDED.drive_id, es_carpeta = EXCLUDED.es_carpeta,
        nombre = EXCLUDED.nombre, vinculada_por = EXCLUDED.vinculada_por, vinculada_en = NOW(), carpeta_padre_id = EXCLUDED.carpeta_padre_id
    `;
    await registrar(sql, autor, [{ cuentaId: id, accion: 'documentos', detalle: `Vinculó documentos de Drive desde la carpeta del contratista: «${sub.name}»` }]);
    vinculadas.push(id);
  }
  return vinculadas;
}

async function vincularDrive(sql: SqlClient, cuentaId: number, token: string, email: string, rawUrl: string, quien: string, autor: string | null): Promise<number[] | null> {
  const id = idDeEnlaceDrive(rawUrl);
  if (!id) throw new HttpError(400, 'Pega el enlace de una carpeta o de un archivo de Google Drive (https://drive.google.com/…).');
  const archivo = await metadatos(token, id).catch((error) => errorDeEnlace(error, email));

  if (esCarpeta(archivo)) {
    // Si lo que se pegó ya es la subcarpeta de una sola cuenta ("Cuenta #2",
    // en vez de la carpeta del contratista que la contiene), subir a su
    // carpeta padre para detectar ahí las demás "Cuenta #N" hermanas y los
    // documentos generales (cédula, RUT...) -- si no, esta cuenta quedaría
    // vinculada sola, sin nada de eso, cada vez que alguien pegara por
    // error el enlace de su propia subcarpeta.
    const esSubcarpetaDeCuenta = numeroDeSubcarpeta(archivo.name) !== null && archivo.parents?.[0];
    const carpetaParaDistribuir = esSubcarpetaDeCuenta
      ? await metadatos(token, archivo.parents![0]).catch((error) => errorDeEnlace(error, email))
      : archivo;
    const distribuidas = await vincularSubcarpetas(sql, cuentaId, token, carpetaParaDistribuir, quien, autor).catch((error) => errorDeEnlace(error, email));
    if (distribuidas) return distribuidas;
  }

  const [actual] = (await sql`SELECT drive_id FROM cuenta_cobro_drive WHERE cuenta_id = ${cuentaId}`) as any[];
  if (actual && actual.drive_id !== archivo.id) await sql`DELETE FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId}`;
  await sql`
    INSERT INTO cuenta_cobro_drive (cuenta_id, url, drive_id, es_carpeta, nombre, vinculada_por, carpeta_padre_id)
    VALUES (${cuentaId}, ${rawUrl.trim()}, ${archivo.id}, ${esCarpeta(archivo)}, ${archivo.name}, ${quien}, NULL)
    ON CONFLICT (cuenta_id) DO UPDATE SET url = EXCLUDED.url, drive_id = EXCLUDED.drive_id, es_carpeta = EXCLUDED.es_carpeta,
      nombre = EXCLUDED.nombre, vinculada_por = EXCLUDED.vinculada_por, vinculada_en = NOW(), carpeta_padre_id = EXCLUDED.carpeta_padre_id
  `;
  if (actual?.drive_id !== archivo.id) {
    await registrar(sql, autor, [{ cuentaId, accion: 'documentos', detalle: `${actual ? 'Cambió el enlace de Drive a' : 'Vinculó documentos de Drive:'} «${archivo.name}»` }]);
  }
  return null;
}

// Pone al día la lista con lo que hay en Drive: agrega lo nuevo, marca para
// releer lo que cambió y quita lo que ya no está.
async function revisarCarpeta(sql: SqlClient, cuentaId: number, token: string, email: string) {
  const [vinculo] = (await sql`SELECT drive_id, es_carpeta, carpeta_padre_id AS "carpetaPadreId" FROM cuenta_cobro_drive WHERE cuenta_id = ${cuentaId}`) as any[];
  if (!vinculo) throw new HttpError(400, 'Esta cuenta no tiene documentos de Drive vinculados.');
  const archivos: ArchivoDrive[] = await (vinculo.es_carpeta ? listarArchivos(token, vinculo.drive_id) : metadatos(token, vinculo.drive_id).then((a) => [a]))
    .catch((error) => errorDeEnlace(error, email));
  // Los que vienen de la carpeta del contratista (no de la subcarpeta propia
  // de esta cuenta) -- cédula, RUT, certificación bancaria -- se marcan como
  // "general" para que la pantalla los distinga de los documentos propios.
  const generales = new Set<string>();
  if (vinculo.carpetaPadreId) {
    // nivel=2 evita que listarArchivos baje a las subcarpetas "Cuenta #N" de
    // la carpeta padre: solo trae lo que está directo ahí.
    const sueltos = await listarArchivos(token, vinculo.carpetaPadreId, 2).catch((error) => errorDeEnlace(error, email));
    const yaIncluidos = new Set(archivos.map((a) => a.id));
    for (const suelto of sueltos) {
      if (!yaIncluidos.has(suelto.id)) archivos.push(suelto);
      generales.add(suelto.id);
    }
  }
  const existentes = new Map(((await sql`SELECT file_id, modificado FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId}`) as any[])
    .map((row) => [row.file_id as string, row.modificado as string]));
  for (const a of archivos) {
    const tamano = a.size ? Number(a.size) : null;
    const modificado = a.modifiedTime ?? '';
    const general = generales.has(a.id);
    if (!existentes.has(a.id)) {
      await sql`
        INSERT INTO cuenta_cobro_documentos (cuenta_id, file_id, nombre, mime_type, tamano, modificado, enlace, general)
        VALUES (${cuentaId}, ${a.id}, ${a.name}, ${a.mimeType}, ${tamano}, ${modificado}, ${a.webViewLink ?? ''}, ${general})
        ON CONFLICT DO NOTHING
      `;
    } else if (existentes.get(a.id) !== modificado) {
      await sql`
        UPDATE cuenta_cobro_documentos SET nombre = ${a.name}, mime_type = ${a.mimeType}, tamano = ${tamano}, modificado = ${modificado},
          enlace = ${a.webViewLink ?? ''}, general = ${general}, tipo = NULL, texto = '', cedula_encontrada = NULL, error = '', leido_en = NULL
        WHERE cuenta_id = ${cuentaId} AND file_id = ${a.id}
      `;
    } else {
      await sql`UPDATE cuenta_cobro_documentos SET general = ${general} WHERE cuenta_id = ${cuentaId} AND file_id = ${a.id}`;
    }
  }
  const vigentes = new Set(archivos.map((a) => a.id));
  for (const fileId of existentes.keys()) {
    if (!vigentes.has(fileId)) await sql`DELETE FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId} AND file_id = ${fileId}`;
  }
  await sql`UPDATE cuenta_cobro_drive SET revisada_en = NOW() WHERE cuenta_id = ${cuentaId}`;
}

async function leerPendientes(sql: SqlClient, cuentaId: number, token: string, inicio: number) {
  const [persona] = (await sql`
    SELECT c.cedula FROM cuentas_cobro cc JOIN contratistas c ON c.contratista_id = cc.contratista_id WHERE cc.cuenta_id = ${cuentaId}
  `) as any[];
  const pendientes = (await sql`
    SELECT file_id, nombre, mime_type FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId} AND tipo IS NULL ORDER BY nombre
  `) as any[];
  for (const doc of pendientes) {
    if (Date.now() - inicio > PRESUPUESTO_LECTURA_MS) break;
    try {
      if (!sePuedeLeer(doc.mime_type)) throw new DriveError(415, 'Este formato no se puede leer. Súbelo como PDF o imagen.');
      const texto = await extraerTexto(token, { id: doc.file_id, name: doc.nombre, mimeType: doc.mime_type });
      await sql`
        UPDATE cuenta_cobro_documentos SET tipo = ${texto ? clasificarDocumento(texto, doc.nombre) : SIN_IDENTIFICAR}, texto = ${texto},
          cedula_encontrada = ${contieneCedula(texto, persona?.cedula ?? '')},
          error = ${texto ? '' : 'Google no encontró texto en el archivo.'}, leido_en = NOW()
        WHERE cuenta_id = ${cuentaId} AND file_id = ${doc.file_id}
      `;
    } catch (error) {
      if (error instanceof DriveError && error.status === 401) errorDeEnlace(error, '');
      await sql`
        UPDATE cuenta_cobro_documentos SET tipo = ${SIN_IDENTIFICAR}, texto = '', cedula_encontrada = NULL, error = ${mensajeDeLectura(error)}, leido_en = NOW()
        WHERE cuenta_id = ${cuentaId} AND file_id = ${doc.file_id}
      `;
    }
  }
}

async function documentosDeCuenta(
  request: VercelRequest,
  response: VercelResponse,
  sql: SqlClient,
  kind: 'contratacionDocumentos' | 'contratacionArchivo',
  cuentaId: number,
  data: any,
  autor: string | null,
) {
  const ok = (payload: unknown) => response.status(200).json({ data: payload, meta: {}, errors: [] });
  const fileId = text(request.method === 'GET' ? request.query.fileId : data.fileId);
  const documento = async () => {
    const [row] = (await sql`
      SELECT file_id, nombre, mime_type, texto, COALESCE(tipo_manual, tipo) AS tipo FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId} AND file_id = ${fileId}
    `) as any[];
    if (!row) throw new HttpError(404, 'Ese documento ya no está en la carpeta de la cuenta.');
    return row;
  };

  if (kind === 'contratacionArchivo' && request.method === 'GET') {
    const row = await documento();
    const { token } = await cuentaDeGoogleConectada(sql, request);
    try {
      const archivo = await metadatos(token, row.file_id);
      const { tipo, contenido } = await descargarParaVer(token, archivo);
      response.setHeader('Content-Type', tipo);
      response.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(archivo.name)}`);
      response.setHeader('Cache-Control', 'private, max-age=300');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Content-Security-Policy', 'sandbox');
      return response.status(200).send(contenido);
    } catch (error) {
      if (error instanceof DriveError && (error.status === 413 || error.status === 415)) throw new HttpError(error.status, error.message);
      errorDeEnlace(error, '');
    }
  }

  if (kind !== 'contratacionDocumentos') throw new HttpError(405, 'Operación no soportada.');

  if (request.method === 'GET') {
    if (fileId) return ok({ texto: (await documento()).texto });
    return ok(await fetchDocumentos(sql, cuentaId));
  }

  if (request.method === 'PATCH') {
    const doc = await documento();
    if (data.releer) {
      await sql`UPDATE cuenta_cobro_documentos SET tipo = NULL, error = '' WHERE cuenta_id = ${cuentaId} AND file_id = ${fileId}`;
    } else {
      const tipo = text(data.tipo);
      if (tipo && ![...TIPOS_DOCUMENTO, SIN_IDENTIFICAR].includes(tipo)) throw new HttpError(400, 'Ese tipo de documento no existe.');
      await sql`UPDATE cuenta_cobro_documentos SET tipo_manual = ${tipo || null} WHERE cuenta_id = ${cuentaId} AND file_id = ${fileId}`;
      const [{ tipo: nuevo }] = (await sql`SELECT COALESCE(tipo_manual, tipo) AS tipo FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId} AND file_id = ${fileId}`) as any[];
      if (nuevo !== doc.tipo) {
        await registrar(sql, autor, [{ cuentaId, accion: 'documentos', detalle: `Cambió el tipo de «${doc.nombre}» de ${doc.tipo ?? 'sin leer'} a ${nuevo ?? 'sin leer'}${tipo ? '' : ' (según el OCR)'}` }]);
      }
    }
    return ok(await fetchDocumentos(sql, cuentaId));
  }

  if (request.method === 'POST') {
    const inicio = Date.now();
    if (typeof data.url === 'string' && !data.url.trim()) {
      await sql`DELETE FROM cuenta_cobro_documentos WHERE cuenta_id = ${cuentaId}`;
      const quitado = (await sql`DELETE FROM cuenta_cobro_drive WHERE cuenta_id = ${cuentaId} RETURNING nombre`) as any[];
      if (quitado[0]) await registrar(sql, autor, [{ cuentaId, accion: 'documentos', detalle: `Quitó el enlace de Drive «${quitado[0].nombre}»` }]);
      return ok(await fetchDocumentos(sql, cuentaId));
    }
    const { token, email } = await cuentaDeGoogleConectada(sql, request);
    let otrasVinculadas: number[] = [];
    if (typeof data.url === 'string') {
      const user = await getSessionUser(request, sql);
      const distribuidas = await vincularDrive(sql, cuentaId, token, email, data.url, user?.email ?? '', autor);
      if (distribuidas) {
        if (!distribuidas.includes(cuentaId)) {
          throw new HttpError(400, 'Esa carpeta tiene subcarpetas por cuenta («Cuenta #…»), pero ninguna coincide con el número de esta cuenta.');
        }
        otrasVinculadas = distribuidas.filter((otroId) => otroId !== cuentaId);
        // Cada cuenta hermana quedó apuntando a su propia subcarpeta, pero
        // nadie ha listado ni leído todavía lo que hay adentro. El evento
        // EVENTO_DRIVE_VINCULADO dispara la lectura desde su propia pantalla,
        // pero solo si esa pantalla está abierta en ese momento -- si nadie
        // la tiene abierta (p. ej. se vinculó desde una vista de solo
        // lectura), se quedaría en "Por leer" para siempre. Por eso también
        // se lee aquí, con el mismo presupuesto de tiempo (inicio) que la
        // cuenta editada: cada una toma lo que quede del presupuesto total.
        for (const otroId of otrasVinculadas) {
          await revisarCarpeta(sql, otroId, token, email);
          await leerPendientes(sql, otroId, token, inicio);
        }
      }
    }
    // Al seguir leyendo (continuar) no hace falta volver a listar la carpeta.
    if (!data.continuar) await revisarCarpeta(sql, cuentaId, token, email);
    await leerPendientes(sql, cuentaId, token, inicio);
    const resultado = await fetchDocumentos(sql, cuentaId);
    return ok(otrasVinculadas.length ? { ...resultado, otrasVinculadas } : resultado);
  }

  throw new HttpError(405, 'Operación no soportada.');
}

// ---------------------------------------------------------------------------
// Historial y observaciones de una cuenta de cobro.

// Datos de la cuenta que se registran campo por campo. Las observaciones van
// aparte: cada una queda en la lista con su autor y fecha.
const CAMPOS_HISTORIAL = [
  'periodo', 'estado', 'fechaRecepcion', 'fechaDevolucion', 'motivoDevolucion', 'fechaRecepcionCorregida',
  'fechaAprobacionEjecucion', 'fechaAprobacionJuridica', 'fechaEnvioPago',
] as const;

interface Cambio { campo: string; antes: string | null; despues: string | null }
interface Evento { cuentaId: number | string; accion: string; detalle?: string; cambios?: Cambio[] }

// Con antes = null (cuenta nueva) quedan los datos con los que nació.
function cambiosDeCuenta(antes: any | null, despues: any): Cambio[] {
  const valor = (x: unknown) => (x === null || x === undefined || x === '' ? null : String(x));
  return CAMPOS_HISTORIAL
    .map((campo) => ({ campo, antes: antes ? valor(antes[campo]) : null, despues: valor(despues?.[campo]) }))
    .filter((cambio) => cambio.antes !== cambio.despues);
}

async function registrar(sql: SqlClient, autor: string | null, eventos: Evento[]) {
  if (eventos.length === 0) return;
  const filas = eventos.map((e) => ({ cuenta_id: Number(e.cuentaId), accion: e.accion, detalle: e.detalle ?? '', cambios: e.cambios ?? [] }));
  await sql`
    INSERT INTO cuenta_cobro_historial (cuenta_id, autor_email, accion, detalle, cambios)
    SELECT x.cuenta_id, ${autor}, x.accion, x.detalle, x.cambios
    FROM jsonb_to_recordset(${JSON.stringify(filas)}::jsonb) AS x(cuenta_id BIGINT, accion TEXT, detalle TEXT, cambios JSONB)
  `;
}

// Lo que cambió la importación, cuenta por cuenta. Si llegó una observación
// a una cuenta que no tenía, entra también a su lista.
async function registrarImportacion(sql: SqlClient, autor: string | null, antes: any[], despues: any[]) {
  const previas = new Map(antes.map((cuenta) => [String(cuenta.id), cuenta]));
  const eventos: Evento[] = [];
  for (const cuenta of despues) {
    const previa = previas.get(String(cuenta.id)) ?? null;
    const cambios = cambiosDeCuenta(previa, cuenta);
    if (!previa) eventos.push({ cuentaId: cuenta.id, accion: 'creada', detalle: 'Por importación', cambios });
    else if (cambios.length > 0) eventos.push({ cuentaId: cuenta.id, accion: 'editada', detalle: 'Por importación', cambios });
    if (cuenta.observaciones && !previa?.observaciones) {
      await sql`INSERT INTO cuenta_cobro_observaciones (cuenta_id, texto, autor_email) VALUES (${Number(cuenta.id)}, ${cuenta.observaciones}, ${autor})`;
    }
  }
  await registrar(sql, autor, eventos);
}

// cuentas_cobro.observaciones = todas las observaciones, una por línea (la
// columna de la tabla y de la plantilla de Excel).
const sincronizarObservaciones = (sql: SqlClient, cuentaId: number) => sql`
  UPDATE cuentas_cobro SET observaciones = COALESCE((
    SELECT string_agg(texto, chr(10) ORDER BY creada_en, observacion_id) FROM cuenta_cobro_observaciones WHERE cuenta_id = ${cuentaId}
  ), ''), updated_at = NOW()
  WHERE cuenta_id = ${cuentaId}
`;

// ---------------------------------------------------------------------------
// Historial de fechas del contrato de un contratista (prórrogas, ajustes de
// inicio, terminación anticipada). Separado del historial de sus cuentas.

const CAMPOS_HISTORIAL_CONTRATO = ['fechaInicio', 'fechaFin', 'fechaLiquidacion', 'motivoLiquidacion'] as const;

// Con antes = null (contrato nuevo) quedan los datos con los que nació.
function cambiosDeContrato(antes: any | null, despues: any): Cambio[] {
  const valor = (x: unknown) => (x === null || x === undefined || x === '' ? null : String(x));
  return CAMPOS_HISTORIAL_CONTRATO
    .map((campo) => ({ campo, antes: antes ? valor(antes[campo]) : null, despues: valor(despues?.[campo]) }))
    .filter((cambio) => cambio.antes !== cambio.despues);
}

async function registrarContrato(sql: SqlClient, autor: string | null, contratistaId: number, detalle: string, cambios: Cambio[]) {
  if (cambios.length === 0) return;
  await sql`
    INSERT INTO contratista_historial (contratista_id, autor_email, detalle, cambios)
    VALUES (${contratistaId}, ${autor}, ${detalle}, ${JSON.stringify(cambios)}::jsonb)
  `;
}

async function fetchHistorialContrato(sql: SqlClient, contratistaId: number) {
  const historial = (await sql`
    SELECT h.historial_id AS id, h.detalle, h.cambios, COALESCE(NULLIF(u.nombre, ''), h.autor_email, '') AS autor,
      TO_CHAR(h.ocurrido_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS fecha
    FROM contratista_historial h LEFT JOIN usuarios_autorizados u ON u.email = h.autor_email
    WHERE h.contratista_id = ${contratistaId}
    ORDER BY h.ocurrido_en DESC, h.historial_id DESC
    LIMIT 100
  `) as any[];
  return historial.map((row) => ({ ...row, id: String(row.id), cambios: Array.isArray(row.cambios) ? row.cambios : [] }));
}

// ---------------------------------------------------------------------------
// Observaciones sobre el proceso de contratación de una persona, con su
// subsanación (una por observación) y los puntos del checklist de
// documentos señalados, cada uno con su nota. Separado de las observaciones
// de las cuentas de cobro (cuenta_cobro_observaciones).

async function fetchObservacionesContrato(sql: SqlClient, contratistaId: number) {
  const observaciones = (await sql`
    SELECT o.observacion_id AS id, o.texto, o.documentos, COALESCE(NULLIF(u.nombre, ''), o.autor_email, '') AS autor,
      TO_CHAR(o.creada_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS fecha,
      o.subsanacion_texto AS "subsanacionTexto",
      COALESCE(NULLIF(su.nombre, ''), o.subsanacion_autor_email, '') AS "subsanacionAutor",
      TO_CHAR(o.subsanada_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS "subsanadaEn"
    FROM contratista_observaciones o
    LEFT JOIN usuarios_autorizados u ON u.email = o.autor_email
    LEFT JOIN usuarios_autorizados su ON su.email = o.subsanacion_autor_email
    WHERE o.contratista_id = ${contratistaId}
    ORDER BY o.creada_en DESC, o.observacion_id DESC
    LIMIT 200
  `) as any[];
  return observaciones.map((row) => ({ ...row, id: String(row.id), documentos: Array.isArray(row.documentos) ? row.documentos : [] }));
}

// Las que siguen sin subsanar en un proyecto, de la más antigua a la más
// reciente: alimentan la campana y el semáforo.
async function fetchObservacionesPendientes(sql: SqlClient, projectId: number) {
  const filas = (await sql`
    SELECT o.observacion_id::text AS id, o.contratista_id::text AS "contratistaId", o.texto, o.documentos,
      COALESCE(NULLIF(u.nombre, ''), o.autor_email, '') AS autor,
      TO_CHAR(o.creada_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS fecha
    FROM contratista_observaciones o
    JOIN contratistas c ON c.contratista_id = o.contratista_id
    LEFT JOIN usuarios_autorizados u ON u.email = o.autor_email
    WHERE c.proyecto_id = ${projectId} AND o.subsanada_en IS NULL
    ORDER BY o.creada_en, o.observacion_id
  `) as any[];
  return filas.map((o) => ({ ...o, documentos: Array.isArray(o.documentos) ? o.documentos : [] }));
}

// contratistas.observaciones = todas las observaciones unidas, una por línea,
// con la nota de cada documento señalado y, si ya la tiene, la subsanación
// (general y por documento) -- la columna de la tabla y de la plantilla de
// Excel. Igual que sincronizarObservaciones para cuentas_cobro.
export function lineaObservacionContrato(o: { texto: string; documentos: unknown; subsanacionTexto: string | null; subsanada: boolean }): string {
  const documentos = (Array.isArray(o.documentos) ? o.documentos : []) as { label?: string; nota?: string; subsanacion?: string }[];
  const juntar = (partes: string[]) => partes.filter(Boolean).join('; ');
  const notas = juntar(documentos.map((doc) => (doc.nota ? `${doc.label}: ${doc.nota}` : doc.label ?? '')));
  let linea = notas ? `${o.texto} (${notas})` : o.texto;
  if (o.subsanada) {
    const individuales = juntar(documentos.map((doc) => (doc.subsanacion ? `${doc.label}: ${doc.subsanacion}` : '')));
    const subsanacion = juntar([o.subsanacionTexto ?? '', individuales]);
    linea += ` — Subsanada${subsanacion ? `: ${subsanacion}` : ''}`;
  }
  return linea;
}

async function sincronizarObservacionesContrato(sql: SqlClient, contratistaId: number) {
  const filas = (await sql`
    SELECT texto, documentos, subsanacion_texto AS "subsanacionTexto", subsanada_en IS NOT NULL AS subsanada
    FROM contratista_observaciones WHERE contratista_id = ${contratistaId}
    ORDER BY creada_en, observacion_id
  `) as any[];
  const observaciones = filas.map(lineaObservacionContrato).join('\n');
  await sql`UPDATE contratistas SET observaciones = ${observaciones}, updated_at = NOW() WHERE contratista_id = ${contratistaId}`;
}

async function fetchBitacora(sql: SqlClient, cuentaId: number) {
  const observaciones = (await sql`
    SELECT o.observacion_id AS id, o.texto, COALESCE(NULLIF(u.nombre, ''), o.autor_email, '') AS autor,
      TO_CHAR(o.creada_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS fecha
    FROM cuenta_cobro_observaciones o LEFT JOIN usuarios_autorizados u ON u.email = o.autor_email
    WHERE o.cuenta_id = ${cuentaId}
    ORDER BY o.creada_en, o.observacion_id
  `) as any[];
  const historial = (await sql`
    SELECT h.historial_id AS id, h.accion, h.detalle, h.cambios, COALESCE(NULLIF(u.nombre, ''), h.autor_email, '') AS autor,
      TO_CHAR(h.ocurrido_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS fecha
    FROM cuenta_cobro_historial h LEFT JOIN usuarios_autorizados u ON u.email = h.autor_email
    WHERE h.cuenta_id = ${cuentaId}
    ORDER BY h.ocurrido_en DESC, h.historial_id DESC
    LIMIT 300
  `) as any[];
  return {
    observaciones: observaciones.map((row) => ({ ...row, id: String(row.id) })),
    historial: historial.map((row) => ({ ...row, id: String(row.id), cambios: Array.isArray(row.cambios) ? row.cambios : [] })),
  };
}

// ---------------------------------------------------------------------------
// Devoluciones: cada una queda guardada con su número. Las columnas de
// devolución de cuentas_cobro son copia de la última.

const fetchDevoluciones = (sql: SqlClient, projectId: number) => sql`
  SELECT d.cuenta_id::text AS "cuentaId", d.numero, TO_CHAR(d.fecha_devolucion, 'YYYY-MM-DD') AS "fechaDevolucion", d.motivo,
    TO_CHAR(d.fecha_recepcion_corregida, 'YYYY-MM-DD') AS "fechaRecepcionCorregida",
    COALESCE(NULLIF(u.nombre, ''), d.creada_por, '') AS "registradaPor",
    TO_CHAR(d.creada_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD') AS "registradaEn"
  FROM cuenta_cobro_devoluciones d
  LEFT JOIN usuarios_autorizados u ON u.email = d.creada_por
  JOIN cuentas_cobro cc ON cc.cuenta_id = d.cuenta_id
  JOIN contratistas c ON c.contratista_id = cc.contratista_id
  WHERE c.proyecto_id = ${projectId}
  ORDER BY d.cuenta_id, d.numero
` as unknown as Promise<any[]>;

const sincronizarDevolucion = (sql: SqlClient, cuentaId: number) => sql`
  UPDATE cuentas_cobro SET
    fecha_devolucion = (SELECT fecha_devolucion FROM cuenta_cobro_devoluciones WHERE cuenta_id = ${cuentaId} ORDER BY numero DESC LIMIT 1),
    motivo_devolucion = COALESCE((SELECT motivo FROM cuenta_cobro_devoluciones WHERE cuenta_id = ${cuentaId} ORDER BY numero DESC LIMIT 1), ''),
    fecha_recepcion_corregida = (SELECT fecha_recepcion_corregida FROM cuenta_cobro_devoluciones WHERE cuenta_id = ${cuentaId} ORDER BY numero DESC LIMIT 1)
  WHERE cuenta_id = ${cuentaId}
`;

// Después de crear o importar: lo que llegó a las columnas de devolución pasa
// a la última devolución (solo los datos vacíos) o, si no tenía, a la No. 1.
async function asegurarDevoluciones(sql: SqlClient, projectId: number, autor: string | null) {
  await sql`
    UPDATE cuenta_cobro_devoluciones d SET
      fecha_devolucion = COALESCE(d.fecha_devolucion, cc.fecha_devolucion),
      motivo = CASE WHEN d.motivo = '' THEN cc.motivo_devolucion ELSE d.motivo END,
      fecha_recepcion_corregida = COALESCE(d.fecha_recepcion_corregida, cc.fecha_recepcion_corregida)
    FROM cuentas_cobro cc JOIN contratistas c ON c.contratista_id = cc.contratista_id
    WHERE d.cuenta_id = cc.cuenta_id AND c.proyecto_id = ${projectId}
      AND d.numero = (SELECT MAX(x.numero) FROM cuenta_cobro_devoluciones x WHERE x.cuenta_id = d.cuenta_id)
  `;
  await sql`
    INSERT INTO cuenta_cobro_devoluciones (cuenta_id, numero, fecha_devolucion, motivo, fecha_recepcion_corregida, creada_por)
    SELECT cc.cuenta_id, 1, cc.fecha_devolucion, cc.motivo_devolucion, cc.fecha_recepcion_corregida, ${autor}
    FROM cuentas_cobro cc JOIN contratistas c ON c.contratista_id = cc.contratista_id
    WHERE c.proyecto_id = ${projectId}
      AND (cc.fecha_devolucion IS NOT NULL OR cc.motivo_devolucion <> '' OR cc.fecha_recepcion_corregida IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM cuenta_cobro_devoluciones x WHERE x.cuenta_id = cc.cuenta_id)
  `;
}

// ---------------------------------------------------------------------------
// El No. de contrato identifica a cada persona: no se repite en el proyecto.
// Se compara sin mayúsculas ni espacios ("CPS 012-2026" = "cps012-2026").

function claveContrato(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/\s+/g, '');
}

async function assertContratoLibre(sql: SqlClient, projectId: number, numeroContrato: string, exceptoId: number | null) {
  const clave = claveContrato(numeroContrato);
  if (!clave) return;
  const [otro] = (await sql`
    SELECT nombres, apellidos FROM contratistas
    WHERE proyecto_id = ${projectId} AND contratista_id <> COALESCE(${exceptoId}::bigint, 0)
      AND UPPER(REGEXP_REPLACE(numero_contrato, '[[:space:]]', '', 'g')) = ${clave}
    LIMIT 1
  `) as any[];
  if (otro) throw new HttpError(409, `El contrato ${numeroContrato} ya está asignado a ${`${otro.nombres} ${otro.apellidos}`.trim()} en este proyecto.`);
}

// ---------------------------------------------------------------------------
// Devoluciones, una por una:
//   POST   {cuentaId, fechaDevolucion, motivo}  → nueva devolución
//   PATCH  {cuentaId, numero, fechaDevolucion?, motivo?, fechaRecepcionCorregida?}
//          → solo la última; las anteriores ya no se modifican
//   DELETE ?cuentaId&numero                     → solo la última (administradores)
// El estado de la cuenta sigue a la devolución: abierta = "Devuelta con
// observaciones", recibida corregida = "Corregida / recibida de nuevo".

const ANTES_DE_APROBAR = ['Pendiente por radicar', 'Recibida', 'En revisión', 'Devuelta con observaciones', 'Corregida / recibida de nuevo'];

function estadoTrasDevolucion(estado: string, ultima: { corregida: string | null } | null): string {
  if (!ANTES_DE_APROBAR.includes(estado)) return estado;
  if (!ultima) return ['Devuelta con observaciones', 'Corregida / recibida de nuevo'].includes(estado) ? 'En revisión' : estado;
  if (!ultima.corregida) return 'Devuelta con observaciones';
  return estado === 'Devuelta con observaciones' ? 'Corregida / recibida de nuevo' : estado;
}

const fmtIso = (iso: string) => iso.split('-').reverse().join('/');

async function devolucionesDeCuenta(sql: SqlClient, method: string | undefined, cuentaId: number, data: any, autor: string | null) {
  const [cuenta] = (await sql`
    SELECT cc.estado, TO_CHAR(cc.fecha_recepcion, 'YYYY-MM-DD') AS recepcion, c.proyecto_id AS "projectId"
    FROM cuentas_cobro cc JOIN contratistas c ON c.contratista_id = cc.contratista_id WHERE cc.cuenta_id = ${cuentaId}
  `) as any[];
  const projectId = Number(cuenta.projectId);
  const lista = (await sql`
    SELECT numero, TO_CHAR(fecha_devolucion, 'YYYY-MM-DD') AS fecha, motivo, TO_CHAR(fecha_recepcion_corregida, 'YYYY-MM-DD') AS corregida
    FROM cuenta_cobro_devoluciones WHERE cuenta_id = ${cuentaId} ORDER BY numero
  `) as any[];
  const ultima = lista.at(-1) ?? null;
  const [antes] = await fetchCuentas(sql, projectId, cuentaId);
  let detalle = '';
  let accion = 'editada';

  if (method === 'POST') {
    const fecha = parseDate(data.fechaDevolucion, 'Fecha de devolución');
    const motivo = text(data.motivo);
    if (!fecha) throw new HttpError(400, 'La fecha de devolución es obligatoria.');
    if (!motivo) throw new HttpError(400, 'Escribe el motivo de la devolución.');
    if (!ANTES_DE_APROBAR.includes(cuenta.estado)) throw new HttpError(400, `La cuenta ya está "${cuenta.estado}": no se puede devolver.`);
    if (!cuenta.recepcion) throw new HttpError(400, 'Primero registra la fecha de recepción de la cuenta.');
    if (fecha < cuenta.recepcion) throw new HttpError(400, `La devolución no puede ser anterior a la recepción de la cuenta (${fmtIso(cuenta.recepcion)}).`);
    if (ultima && !ultima.corregida) {
      throw new HttpError(400, `La devolución No. ${ultima.numero} aún no vuelve corregida. Registra su recepción corregida antes de una nueva devolución.`);
    }
    if (ultima && fecha < ultima.corregida) {
      throw new HttpError(400, `La devolución no puede ser anterior a la recepción corregida de la No. ${ultima.numero} (${fmtIso(ultima.corregida)}).`);
    }
    const numero = (ultima?.numero ?? 0) + 1;
    await sql`
      INSERT INTO cuenta_cobro_devoluciones (cuenta_id, numero, fecha_devolucion, motivo, creada_por)
      VALUES (${cuentaId}, ${numero}, ${fecha}::date, ${motivo}, ${autor})
    `;
    accion = 'devolucion';
    detalle = `Devolución No. ${numero}: ${motivo}`;
  } else if (method === 'PATCH') {
    const numero = Number(data.numero);
    if (!ultima || numero !== ultima.numero) throw new HttpError(400, 'Solo se puede modificar la última devolución; las anteriores quedan como se registraron.');
    const fecha = 'fechaDevolucion' in data ? parseDate(data.fechaDevolucion, 'Fecha de devolución') : ultima.fecha;
    const motivo = 'motivo' in data ? text(data.motivo) : ultima.motivo;
    const corregida = 'fechaRecepcionCorregida' in data ? parseDate(data.fechaRecepcionCorregida, 'Recepción corregida') : ultima.corregida;
    if (!fecha) throw new HttpError(400, 'La fecha de devolución es obligatoria.');
    if (!motivo) throw new HttpError(400, 'Escribe el motivo de la devolución.');
    if (corregida && corregida < fecha) throw new HttpError(400, `La recepción corregida no puede ser anterior a la devolución (${fmtIso(fecha)}).`);
    const previa = lista.at(-2);
    if (previa?.corregida && fecha < previa.corregida) {
      throw new HttpError(400, `La devolución no puede ser anterior a la recepción corregida de la No. ${previa.numero} (${fmtIso(previa.corregida)}).`);
    }
    await sql`
      UPDATE cuenta_cobro_devoluciones SET fecha_devolucion = ${fecha}::date, motivo = ${motivo}, fecha_recepcion_corregida = ${corregida}::date
      WHERE cuenta_id = ${cuentaId} AND numero = ${numero}
    `;
    detalle = corregida && !ultima.corregida ? `Recepción corregida de la devolución No. ${numero}` : `Devolución No. ${numero}`;
  } else if (method === 'DELETE') {
    const numero = Number(data.numero);
    if (!ultima || numero !== ultima.numero) throw new HttpError(400, 'Solo se puede eliminar la última devolución.');
    await sql`DELETE FROM cuenta_cobro_devoluciones WHERE cuenta_id = ${cuentaId} AND numero = ${numero}`;
    accion = 'devolucion_eliminada';
    detalle = `Devolución No. ${numero}: ${ultima.motivo}`;
  } else {
    throw new HttpError(405, 'Operación no soportada.');
  }

  const [nuevaUltima] = (await sql`
    SELECT TO_CHAR(fecha_recepcion_corregida, 'YYYY-MM-DD') AS corregida FROM cuenta_cobro_devoluciones
    WHERE cuenta_id = ${cuentaId} ORDER BY numero DESC LIMIT 1
  `) as any[];
  const estado = estadoTrasDevolucion(cuenta.estado, nuevaUltima ?? null);
  await sql`UPDATE cuentas_cobro SET estado = ${estado}, updated_at = NOW() WHERE cuenta_id = ${cuentaId}`;
  await sincronizarDevolucion(sql, cuentaId);
  const [despues] = await fetchCuentas(sql, projectId, cuentaId);
  await registrar(sql, autor, [{ cuentaId, accion, detalle, cambios: cambiosDeCuenta(antes, despues) }]);
  return { id: String(cuentaId), estado };
}
