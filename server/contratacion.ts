import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAccessibleProjectIds, getModuleLevelRequest, getSessionUser } from './admin-auth.js';

// Seguimiento del personal contratado y sus cuentas de cobro. Vive fuera de
// api/ (tope de 12 funciones de Vercel Hobby) y se despacha desde
// api/catalogs.ts por `kind`.

type SqlClient = ReturnType<typeof import('@neondatabase/serverless').neon>;

// Mismos valores que las listas desplegables de la plantilla de Excel -- se
// repiten en src/components/contratacion/contratacionShared.ts y en los CHECK
// de la migración 060.
const DOCUMENTOS_OPCIONES = ['Sí', 'No', 'Pendiente'];
const ESTADOS_CUENTA = [
  'Pendiente por radicar', 'Recibida', 'En revisión', 'Devuelta con observaciones',
  'Corregida / recibida de nuevo', 'Aprobada', 'Enviada a pago', 'Pagada',
];

const KINDS = [
  'contratacionProyectos', 'contratacion', 'contratista', 'contratacionCuenta',
  'contratacionGenerar', 'contratacionImport',
] as const;
type ContratacionKind = (typeof KINDS)[number];

export function isContratacionKind(kind: unknown): kind is ContratacionKind {
  return typeof kind === 'string' && (KINDS as readonly string[]).includes(kind);
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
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

function parseOption(value: unknown, options: string[], fallback: string, label: string): string {
  const raw = text(value) || fallback;
  if (!options.includes(raw)) throw new HttpError(400, `${label}: "${raw}" no es una opción válida.`);
  return raw;
}

// La cédula se compara y se guarda sin puntos ni espacios, para que
// "1.047.000" y "1047000" sean la misma persona.
const normalizeCedula = (value: unknown) => text(value).replace(/[.\s]/g, '');
const normalizeName = (nombres: unknown, apellidos: unknown) =>
  `${text(nombres)} ${text(apellidos)}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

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
    honorarios: parseHonorarios(data?.honorarios),
    fechaSolicitudDocumentos: parseDate(data?.fechaSolicitudDocumentos, 'Solicitud de documentos'),
    documentosCompletos: parseOption(data?.documentosCompletos, DOCUMENTOS_OPCIONES, 'Pendiente', 'Documentos completos'),
    fechaSolicitudJuridica: parseDate(data?.fechaSolicitudJuridica, 'Solicitud a jurídica'),
    fechaRecepcionContrato: parseDate(data?.fechaRecepcionContrato, 'Recepción de contrato'),
    numeroContrato: text(data?.numeroContrato),
    fechaInicio: parseDate(data?.fechaInicio, 'Fecha de inicio'),
    observaciones: text(data?.observaciones),
  };
}

function parseCuenta(data: any) {
  return {
    estado: parseOption(data?.estado, ESTADOS_CUENTA, 'Pendiente por radicar', 'Estado de la cuenta'),
    fechaRecepcion: parseDate(data?.fechaRecepcion, 'Recepción de la cuenta'),
    fechaDevolucion: parseDate(data?.fechaDevolucion, 'Devolución'),
    motivoDevolucion: text(data?.motivoDevolucion),
    fechaRecepcionCorregida: parseDate(data?.fechaRecepcionCorregida, 'Recepción de la cuenta corregida'),
    fechaAprobacion: parseDate(data?.fechaAprobacion, 'Aprobación'),
    fechaEnvioPago: parseDate(data?.fechaEnvioPago, 'Envío a pago'),
    observaciones: text(data?.observaciones),
  };
}

const fetchContratistas = (sql: SqlClient, projectId: number, id: number | null = null) => sql`
  SELECT contratista_id AS id, proyecto_id AS "projectId", numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio,
    honorarios_mensuales AS honorarios,
    TO_CHAR(fecha_solicitud_documentos, 'YYYY-MM-DD') AS "fechaSolicitudDocumentos",
    documentos_completos AS "documentosCompletos",
    TO_CHAR(fecha_solicitud_juridica, 'YYYY-MM-DD') AS "fechaSolicitudJuridica",
    TO_CHAR(fecha_recepcion_contrato, 'YYYY-MM-DD') AS "fechaRecepcionContrato",
    numero_contrato AS "numeroContrato",
    TO_CHAR(fecha_inicio, 'YYYY-MM-DD') AS "fechaInicio",
    observaciones
  FROM contratistas
  WHERE proyecto_id = ${projectId} AND (${id}::bigint IS NULL OR contratista_id = ${id}::bigint)
  ORDER BY numero ASC
` as unknown as Promise<any[]>;

const fetchCuentas = (sql: SqlClient, projectId: number, id: number | null = null) => sql`
  SELECT cc.cuenta_id AS id, cc.contratista_id AS "contratistaId", cc.numero, TO_CHAR(cc.periodo, 'YYYY-MM') AS periodo, cc.estado,
    TO_CHAR(cc.fecha_recepcion, 'YYYY-MM-DD') AS "fechaRecepcion",
    TO_CHAR(cc.fecha_devolucion, 'YYYY-MM-DD') AS "fechaDevolucion",
    cc.motivo_devolucion AS "motivoDevolucion",
    TO_CHAR(cc.fecha_recepcion_corregida, 'YYYY-MM-DD') AS "fechaRecepcionCorregida",
    TO_CHAR(cc.fecha_aprobacion, 'YYYY-MM-DD') AS "fechaAprobacion",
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
    const level = await getModuleLevelRequest(request, sql, 'contratacion');
    if (level === 'none') throw new HttpError(403, 'No tienes acceso a Contratación.');
    const isWrite = request.method !== 'GET';
    if (isWrite && level !== 'edit') throw new HttpError(403, 'No tienes permiso de edición en Contratación.');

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
      const [contratistas, cuentas] = await Promise.all([fetchContratistas(sql, projectId), fetchCuentas(sql, projectId)]);
      return ok(contratistas.map((c) => ({
        ...mapContratista(c),
        cuentas: cuentas.filter((cuenta) => String(cuenta.contratistaId) === String(c.id)).map(mapCuenta),
      })));
    }

    if (kind === 'contratista') {
      if (request.method === 'POST') {
        const projectId = parseId(data.projectId, 'El proyecto');
        await assertProject(projectId);
        const c = parseContratista(data);
        const [row] = (await sql`
          INSERT INTO contratistas (proyecto_id, numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio, honorarios_mensuales,
            fecha_solicitud_documentos, documentos_completos, fecha_solicitud_juridica, fecha_recepcion_contrato, numero_contrato, fecha_inicio, observaciones)
          SELECT ${projectId}::bigint, COALESCE(MAX(numero), 0) + 1, ${c.nombres}, ${c.apellidos}, ${c.cedula}, ${c.celular}, ${c.celular2},
            ${c.cargo}, ${c.municipio}, ${c.honorarios}::numeric, ${c.fechaSolicitudDocumentos}::date, ${c.documentosCompletos},
            ${c.fechaSolicitudJuridica}::date, ${c.fechaRecepcionContrato}::date, ${c.numeroContrato}, ${c.fechaInicio}::date, ${c.observaciones}
          FROM contratistas WHERE proyecto_id = ${projectId}::bigint
          RETURNING contratista_id AS id
        `) as any[];
        return ok({ id: String(row.id) }, 201);
      }
      if (request.method === 'PATCH') {
        const id = parseId(body.id, 'El contratista');
        const projectId = await projectOfContratista(sql, id);
        await assertProject(projectId);
        // Cambios parciales: lo que no viene en data conserva su valor.
        const [current] = await fetchContratistas(sql, projectId, id);
        const c = parseContratista({ ...current, ...data });
        await sql`
          UPDATE contratistas SET nombres = ${c.nombres}, apellidos = ${c.apellidos}, cedula = ${c.cedula}, celular = ${c.celular},
            celular2 = ${c.celular2}, cargo = ${c.cargo}, municipio = ${c.municipio}, honorarios_mensuales = ${c.honorarios}::numeric,
            fecha_solicitud_documentos = ${c.fechaSolicitudDocumentos}::date, documentos_completos = ${c.documentosCompletos},
            fecha_solicitud_juridica = ${c.fechaSolicitudJuridica}::date, fecha_recepcion_contrato = ${c.fechaRecepcionContrato}::date,
            numero_contrato = ${c.numeroContrato}, fecha_inicio = ${c.fechaInicio}::date, observaciones = ${c.observaciones}, updated_at = NOW()
          WHERE contratista_id = ${id}
        `;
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
        const c = parseCuenta(data);
        const [row] = (await sql`
          INSERT INTO cuentas_cobro (contratista_id, numero, periodo, estado, fecha_recepcion, fecha_devolucion, motivo_devolucion,
            fecha_recepcion_corregida, fecha_aprobacion, fecha_envio_pago, observaciones)
          SELECT ${contratistaId}::bigint, COALESCE(MAX(numero), 0) + 1, ${periodo}::date, ${c.estado}, ${c.fechaRecepcion}::date,
            ${c.fechaDevolucion}::date, ${c.motivoDevolucion}, ${c.fechaRecepcionCorregida}::date, ${c.fechaAprobacion}::date,
            ${c.fechaEnvioPago}::date, ${c.observaciones}
          FROM cuentas_cobro WHERE contratista_id = ${contratistaId}::bigint
          RETURNING cuenta_id AS id
        `) as any[];
        return ok({ id: String(row.id) }, 201);
      }
      if (request.method === 'PATCH') {
        const id = parseId(body.id, 'La cuenta');
        const projectId = await projectOfCuenta(sql, id);
        await assertProject(projectId);
        const [current] = await fetchCuentas(sql, projectId, id);
        const merged = { ...current, ...data };
        const periodo = parsePeriodo(merged.periodo);
        const c = parseCuenta(merged);
        await sql`
          UPDATE cuentas_cobro SET periodo = ${periodo}::date, estado = ${c.estado}, fecha_recepcion = ${c.fechaRecepcion}::date,
            fecha_devolucion = ${c.fechaDevolucion}::date, motivo_devolucion = ${c.motivoDevolucion},
            fecha_recepcion_corregida = ${c.fechaRecepcionCorregida}::date, fecha_aprobacion = ${c.fechaAprobacion}::date,
            fecha_envio_pago = ${c.fechaEnvioPago}::date, observaciones = ${c.observaciones}, updated_at = NOW()
          WHERE cuenta_id = ${id}
        `;
        return ok({ id: String(id) });
      }
      if (request.method === 'DELETE') {
        const id = parseId(request.query.id, 'La cuenta');
        await assertProject(await projectOfCuenta(sql, id));
        await sql`DELETE FROM cuentas_cobro WHERE cuenta_id = ${id}`;
        return ok({ id: String(id) });
      }
    }

    // Abre de una vez la cuenta del mes ("Pendiente por radicar") para todo
    // el personal que aún no la tiene. Quien inicia después de ese mes queda
    // por fuera.
    if (kind === 'contratacionGenerar' && request.method === 'POST') {
      const projectId = parseId(data.projectId, 'El proyecto');
      await assertProject(projectId);
      const periodo = parsePeriodo(data.periodo);
      const rows = (await sql`
        INSERT INTO cuentas_cobro (contratista_id, numero, periodo)
        SELECT c.contratista_id, COALESCE((SELECT MAX(cc.numero) FROM cuentas_cobro cc WHERE cc.contratista_id = c.contratista_id), 0) + 1, ${periodo}::date
        FROM contratistas c
        WHERE c.proyecto_id = ${projectId}
          AND (c.fecha_inicio IS NULL OR c.fecha_inicio < (${periodo}::date + INTERVAL '1 month'))
        ON CONFLICT (contratista_id, periodo) DO NOTHING
        RETURNING cuenta_id AS id
      `) as any[];
      return ok({ created: rows.length }, 201);
    }

    // Importación de la plantilla. Quien ya existe en el proyecto (misma
    // cédula, o mismo nombre si a alguno de los dos le falta la cédula) se
    // omite: reimportar nunca pisa lo que ya se editó en la app.
    if (kind === 'contratacionImport' && request.method === 'POST') {
      const projectId = parseId(data.projectId, 'El proyecto');
      await assertProject(projectId);
      const rows = Array.isArray(data.rows) ? data.rows : [];
      if (rows.length === 0) throw new HttpError(400, 'El archivo no tiene filas para importar.');
      if (rows.length > 1000) throw new HttpError(400, 'El archivo supera el máximo de 1.000 filas.');
      const hasCuentas = rows.some((row: any) => row?.cuenta);
      const periodo = hasCuentas ? parsePeriodo(data.periodo) : null;

      const known = (await sql`
        SELECT nombres, apellidos, cedula, numero FROM contratistas WHERE proyecto_id = ${projectId}
      `) as any[];
      const people = known.map((p) => ({ cedula: normalizeCedula(p.cedula), name: normalizeName(p.nombres, p.apellidos) }));
      let nextNumero = known.reduce((max, p) => Math.max(max, Number(p.numero)), 0) + 1;

      const toInsert: any[] = [];
      const skipped: string[] = [];
      rows.forEach((row: any, index: number) => {
        let contratista;
        let cuenta;
        try {
          contratista = parseContratista(row);
          cuenta = row?.cuenta ? parseCuenta(row.cuenta) : null;
        } catch (error) {
          if (error instanceof HttpError) throw new HttpError(400, `Fila ${Number(row?.fila) || index + 1}: ${error.message}`);
          throw error;
        }
        const name = normalizeName(contratista.nombres, contratista.apellidos);
        const exists = people.some((p) => (p.cedula && contratista.cedula ? p.cedula === contratista.cedula : p.name === name));
        if (exists) {
          skipped.push(`${contratista.nombres} ${contratista.apellidos}`.trim());
          return;
        }
        people.push({ cedula: contratista.cedula, name });
        toInsert.push({ numero: nextNumero++, ...contratista, cuenta });
      });

      if (toInsert.length > 0) {
        // Todo en una sola sentencia: o entran todas las personas con sus
        // cuentas, o no entra ninguna.
        await sql`
          WITH src AS (
            SELECT * FROM jsonb_to_recordset(${JSON.stringify(toInsert)}::jsonb) AS x(
              numero INTEGER, nombres TEXT, apellidos TEXT, cedula TEXT, celular TEXT, celular2 TEXT, cargo TEXT, municipio TEXT,
              honorarios NUMERIC, "fechaSolicitudDocumentos" DATE, "documentosCompletos" TEXT, "fechaSolicitudJuridica" DATE,
              "fechaRecepcionContrato" DATE, "numeroContrato" TEXT, "fechaInicio" DATE, observaciones TEXT, cuenta JSONB
            )
          ), ins AS (
            INSERT INTO contratistas (proyecto_id, numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio, honorarios_mensuales,
              fecha_solicitud_documentos, documentos_completos, fecha_solicitud_juridica, fecha_recepcion_contrato, numero_contrato, fecha_inicio, observaciones)
            SELECT ${projectId}::bigint, numero, nombres, apellidos, cedula, celular, celular2, cargo, municipio, honorarios,
              "fechaSolicitudDocumentos", "documentosCompletos", "fechaSolicitudJuridica", "fechaRecepcionContrato", "numeroContrato", "fechaInicio", observaciones
            FROM src
            RETURNING contratista_id, numero
          )
          INSERT INTO cuentas_cobro (contratista_id, numero, periodo, estado, fecha_recepcion, fecha_devolucion, motivo_devolucion,
            fecha_recepcion_corregida, fecha_aprobacion, fecha_envio_pago, observaciones)
          SELECT ins.contratista_id, 1, ${periodo}::date, src.cuenta->>'estado', (src.cuenta->>'fechaRecepcion')::date,
            (src.cuenta->>'fechaDevolucion')::date, src.cuenta->>'motivoDevolucion', (src.cuenta->>'fechaRecepcionCorregida')::date,
            (src.cuenta->>'fechaAprobacion')::date, (src.cuenta->>'fechaEnvioPago')::date, src.cuenta->>'observaciones'
          FROM ins JOIN src ON src.numero = ins.numero
          WHERE jsonb_typeof(src.cuenta) = 'object'
        `;
      }
      return ok({ created: toInsert.length, skipped }, 201);
    }

    throw new HttpError(405, 'Operación no soportada.');
  } catch (error) {
    const fail = (status: number, message: string) => response.status(status).json({ data: null, meta: {}, errors: [message] });
    if (error instanceof HttpError) return fail(error.status, error.message);
    const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
    if (code === '42P01') return fail(503, 'Falta ejecutar la migración 060 (Contratación) en la base de datos.');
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
  return { ...row, id: String(row.id), projectId: String(row.projectId), honorarios: row.honorarios === null ? null : Number(row.honorarios) };
}

function mapCuenta(row: any) {
  return { ...row, id: String(row.id), contratistaId: String(row.contratistaId) };
}
