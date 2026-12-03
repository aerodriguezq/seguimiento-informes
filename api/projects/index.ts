import type { VercelRequest, VercelResponse } from '@vercel/node';
import { canEditModuleRequest, isAdminRequest, getAccessibleProjectIds } from '../../server/admin-auth.js';
import { getSheetTitleByGid, getSheetGridWithBackgrounds, getSheetValues, listSheetTabs, type SheetCell, type SheetValue, type SheetTab } from '../../server/google-sheets.js';
import { getDriveFileMeta, downloadDriveFileBuffer, getConnectedAccessToken } from '../../server/google-drive.js';
import { isExcelMimeType, loadExcelWorkbook, findExcelSheetByName, getExcelGridWithBackgrounds, getExcelValues } from '../../server/excel-seguimiento-source.js';
import { parseCronograma } from '../../server/cronograma-parser.js';
import {
  parseGanttMensual,
  extractValorUnitarioPorSubactividad,
  deriveGanttFinanciero,
  extractAvanceGeneralFinanciero,
  type GanttMensualPayload,
} from '../../server/gantt-mensual-parser.js';
import {
  parseReferenciaLineas,
  parseInsumosDetalle,
  parseAbono,
  parseMaterialVegetal,
  parseEntregaInsumos,
  parseEntregaEstimada,
  parseBeneficiariosKpis,
  type PistaAgg,
  type Kpi,
} from '../../server/seguimiento-parsers.js';
import { getSweepGate, recordSweepRun } from '../../server/sweep-config.js';
import { withApiMetrics } from '../../server/metrics.js';
import { toClientErrorMessage } from '../../server/errors.js';

type SqlClient = ReturnType<typeof import('@neondatabase/serverless').neon>;

// Varias lecturas de este archivo (Seguimiento y los subrecursos de
// proyecto) solo exigían que projectId/seguimientoId fuera un número
// válido, nunca que el usuario tuviera sesión ni acceso a ESE proyecto --
// con ids secuenciales, cualquiera podía recorrerlos a mano. Mismo criterio
// que getAccessibleProjectIds en todo el resto de la app.
async function hasProjectAccess(request: VercelRequest, sql: SqlClient, projectId: number): Promise<boolean> {
  const accessibleIds = await getAccessibleProjectIds(request, sql);
  return accessibleIds === 'all' || accessibleIds.includes(projectId);
}

// Para las lecturas que solo reciben seguimientoId (no projectId directo):
// resuelve a qué proyecto pertenece esa hoja de seguimiento y aplica el
// mismo criterio de acceso. true también cuando la hoja no existe --- el
// 404/400 correspondiente lo sigue emitiendo cada handler.
async function hasSeguimientoAccess(request: VercelRequest, sql: SqlClient, seguimientoId: number): Promise<boolean> {
  const [row] = (await sql`SELECT proyecto_id AS "projectId" FROM seguimiento_config WHERE seguimiento_id = ${seguimientoId}`) as any[];
  if (!row?.projectId) return true;
  return hasProjectAccess(request, sql, Number(row.projectId));
}

// Cuando una hoja de Seguimiento queda ligada a un informe mensual ya
// entregado, su link queda también como adjunto de ESE informe -- mismo
// patrón que ya usan los adjuntos automáticos en api/reports.ts (acción
// "attachment"), solo que acá no hay forma de distinguir si el id guardado
// es de una Hoja de Google nativa o un .xlsx subido a Drive (extractSheetIds
// en el frontend ya perdió esa distinción), así que se usa el link
// genérico "abrir en Drive" que funciona para cualquiera de los dos.
// Mismo criterio de "entregado" que ya usa groupReportsByStep en el
// frontend: flujo completado o estado Enviado -- se repite acá porque un
// informe tiene que confirmarse como entregado tanto al crear una hoja
// nueva ligada a él como al asignárselo después a una ya existente.
async function isInformeEntregadoDelProyecto(sql: SqlClient, informeId: number, projectId: number): Promise<boolean> {
  const [row] = (await sql`
    SELECT informe_id AS id FROM informes
    WHERE informe_id = ${informeId} AND proyecto_id = ${projectId} AND (flujo_completado = TRUE OR estado = 'Enviado')
  `) as any[];
  return Boolean(row);
}

async function attachSeguimientoToInforme(sql: SqlClient, informeId: number, nombreHoja: string, spreadsheetId: string) {
  const driveUrl = `https://drive.google.com/open?id=${spreadsheetId}`;
  await sql`
    INSERT INTO informe_adjuntos (adjunto_id, informe_id, nombre, drive_url, subido_por, subido_en)
    VALUES (
      nextval('informe_adjuntos_adjunto_id_seq'),
      ${informeId}, ${`Cronograma de Seguimiento: ${nombreHoja}`}, ${driveUrl}, 'Seguimiento', NOW()
    )
  `;
}

// Para una hoja en modo "vincular a TODOS los informes": el adjunto
// retroactivo a los que ya están entregados en este momento (los que se
// entreguen después quedan cubiertos aparte, por attachVinculaTodosSheets
// en api/reports.ts, que corre justo cuando un informe pasa a entregado).
async function attachSeguimientoToAllDelivered(sql: SqlClient, projectId: number, nombreHoja: string, spreadsheetId: string) {
  const delivered = (await sql`
    SELECT informe_id AS id FROM informes WHERE proyecto_id = ${projectId} AND (flujo_completado = TRUE OR estado = 'Enviado')
  `) as any[];
  for (const row of delivered) {
    await attachSeguimientoToInforme(sql, Number(row.id), nombreHoja, spreadsheetId);
  }
  return delivered.length;
}

const GOOGLE_SHEETS_MIME = 'application/vnd.google-apps.spreadsheet';

const SEGUIMIENTO_SHEET_NAMES = {
  insumosDetalle: 'Insumos Detalle',
  abono: 'Abono',
  materialVegetal: 'Material Vegetal',
  entregaInsumos: 'Entrega Insumos',
  entregaEstimada: 'Entrega Estimada Manual',
  referenciaLineas: 'Referencia SubActividad-Linea',
  beneficiarios: 'Beneficiarios',
};

// El driver de Neon devuelve columnas NUMERIC como texto (para no perder
// precisión), no como number — hay que convertirlas explícitamente o
// romperán cualquier .toFixed()/aritmética del lado del cliente.
function toNumOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Un proyecto puede tener varias hojas configuradas (mismo formato, ej.
// varios contratos/fases) -- esto lista las disponibles para que el
// frontend muestre un selector, sin traer los datos pesados de cada una.
async function listSeguimientoSheets(sql: SqlClient, projectId: number) {
  return (await sql`
    SELECT seguimiento_id AS "seguimientoId", nombre, spreadsheet_id AS "spreadsheetId",
      cronograma_gid AS "cronogramaGid", ultima_importacion AS "lastImportAt", ultimo_error AS "lastError"
    FROM seguimiento_config WHERE proyecto_id = ${projectId} ORDER BY seguimiento_id ASC
  `) as any[];
}

async function fetchSeguimiento(sql: SqlClient, seguimientoId: number) {
  const [config] = (await sql`
    SELECT seguimiento_id AS "seguimientoId", proyecto_id AS "projectId", nombre, formato,
      spreadsheet_id AS "spreadsheetId", cronograma_gid AS "cronogramaGid",
      ultima_importacion AS "lastImportAt", ultimo_error AS "lastError",
      insumos_columnas_visibles AS "insumosColumnasVisibles", drive_folder_url AS "driveFolderUrl",
      informe_id AS "informeId", vincula_todos_informes AS "vinculaTodosInformes"
    FROM seguimiento_config WHERE seguimiento_id = ${seguimientoId}
  `) as any[];

  const rows = (await sql`
    SELECT fila_id AS id, sub_actividad AS "subActividad", concepto,
      total_toneladas AS "totalToneladas", toneladas_riego_abono AS "toneladasRiegoAbono",
      observaciones, es_resumen AS "isResumen"
    FROM seguimiento_cronograma_filas WHERE seguimiento_id = ${seguimientoId} ORDER BY orden ASC
  `) as any[];

  const referencia = (await sql`
    SELECT sub_actividad AS "subActividad", linea_productiva AS "lineaProductiva"
    FROM seguimiento_referencia_lineas WHERE seguimiento_id = ${seguimientoId}
  `) as any[];
  const lineaBySub: Record<string, string> = {};
  referencia.forEach((r: any) => { lineaBySub[r.subActividad] = r.lineaProductiva; });

  const pistas = ((await sql`
    SELECT linea_productiva AS "lineaProductiva", pista,
      TO_CHAR(fecha_inicio, 'YYYY-MM-DD') AS "fechaInicio", TO_CHAR(fecha_fin, 'YYYY-MM-DD') AS "fechaFin",
      cantidad_total AS "cantidadTotal", cantidad_entregada AS "cantidadEntregada",
      toneladas_total AS "toneladasTotal", hectareas
    FROM seguimiento_linea_pistas WHERE seguimiento_id = ${seguimientoId}
  `) as any[]).map((p: any) => ({
    ...p,
    cantidadTotal: toNumOrNull(p.cantidadTotal) ?? 0,
    cantidadEntregada: toNumOrNull(p.cantidadEntregada) ?? 0,
    toneladasTotal: toNumOrNull(p.toneladasTotal),
    hectareas: toNumOrNull(p.hectareas),
  }));

  const proyeccion = ((await sql`
    SELECT sub_actividad AS "subActividad", TO_CHAR(fecha_inicio, 'YYYY-MM-DD') AS "fechaInicio",
      TO_CHAR(fecha_fin, 'YYYY-MM-DD') AS "fechaFin", dias_entrega AS "diasEntrega",
      beneficiarios_por_dia AS "beneficiariosPorDia", total_toneladas_kit AS "totalToneladasKit"
    FROM seguimiento_proyeccion WHERE seguimiento_id = ${seguimientoId}
  `) as any[]).map((p: any) => ({
    ...p,
    diasEntrega: toNumOrNull(p.diasEntrega),
    beneficiariosPorDia: toNumOrNull(p.beneficiariosPorDia),
    totalToneladasKit: toNumOrNull(p.totalToneladasKit),
  }));
  const proyeccionBySub: Record<string, any> = {};
  proyeccion.forEach((p: any) => { proyeccionBySub[p.subActividad] = p; });

  const kpiRows = (await sql`SELECT tipo, total, avance FROM seguimiento_kpis WHERE seguimiento_id = ${seguimientoId}`) as any[];
  const kpis: Record<string, { total: number; avance: number }> = {};
  kpiRows.forEach((k: any) => { kpis[k.tipo] = { total: toNumOrNull(k.total) ?? 0, avance: toNumOrNull(k.avance) ?? 0 }; });

  return {
    config: config || null,
    kpis,
    rows: rows.map((r: any) => {
      const linea = lineaBySub[r.subActividad] || null;
      const pistasFila = linea ? pistas.filter((p: any) => p.lineaProductiva === linea) : [];
      return {
        ...r,
        totalToneladas: toNumOrNull(r.totalToneladas),
        toneladasRiegoAbono: toNumOrNull(r.toneladasRiegoAbono),
        lineaProductiva: linea,
        pistas: pistasFila,
        proyeccion: proyeccionBySub[r.subActividad] || null,
      };
    }),
  };
}

// Formato "Gantt mensual": Plan/Ejecutado por mes y por subactividad,
// agrupadas por Actividad -- ver parseGanttMensual. GANTT FINANCIERO (si
// existe) solo aporta el Valor Unitario por subactividad; sus montos
// mensuales se derivan multiplicando los del Físico, en vez de leer sus
// propias columnas de mes (son fórmulas que a menudo no cachean el
// resultado cuando da 0).
async function importGanttMensual(
  sql: SqlClient,
  seguimientoId: number,
  fisico: GanttMensualPayload,
  findSiblingValues: (namePattern: string) => Promise<SheetValue[][] | null>,
) {
  const financieroGrid = await findSiblingValues('financiero');
  const valorUnitarioList = financieroGrid ? extractValorUnitarioPorSubactividad(financieroGrid) : null;
  const financiero = valorUnitarioList ? deriveGanttFinanciero(fisico, valorUnitarioList) : null;
  // Avance financiero GENERAL del proyecto (ponderado por plata, no por
  // cantidad de subactividades) -- viene de un bloque resumen aparte de
  // GANTT FINANCIERO, con lo que ya ejecutó/planeó TODO el proyecto, mes a
  // mes acumulado.
  const avanceGeneral = financieroGrid ? extractAvanceGeneralFinanciero(financieroGrid, fisico.meses.length) : null;

  // Limpia tanto el formato clásico (por si esta hoja tenía datos de un
  // vínculo anterior) como el Gantt mensual de una importación previa.
  await sql`DELETE FROM seguimiento_cronograma_filas WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_referencia_lineas WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_linea_pistas WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_proyeccion WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_kpis WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_insumos_detalle WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_gantt_subactividades WHERE seguimiento_id = ${seguimientoId}`;

  const buildRows = (tipo: string, payload: GanttMensualPayload) =>
    payload.subactividades.map((s, i) => ({
      seguimiento_id: seguimientoId,
      tipo,
      orden: i,
      actividad: s.actividad,
      descripcion: s.descripcion,
      sub_actividad: s.subActividad,
      meta: s.meta,
      unidad: s.unidad,
      meses: payload.meses,
      plan_meses: s.plan,
      ejecutado_meses: s.ejecutado,
    }));

  const resumenRow = avanceGeneral
    ? [{
        seguimiento_id: seguimientoId,
        tipo: 'resumen',
        orden: 0,
        actividad: 'Avance financiero general',
        descripcion: '',
        sub_actividad: 'planificado_vs_ejecutado',
        meta: avanceGeneral.totalPlanificado,
        unidad: 'COP',
        meses: fisico.meses,
        plan_meses: avanceGeneral.planificadoAcumulado,
        ejecutado_meses: avanceGeneral.ejecutadoAcumulado,
      }]
    : [];

  const allRows = buildRows('fisico', fisico).concat(financiero ? buildRows('financiero', financiero) : []).concat(resumenRow);
  if (allRows.length > 0) {
    await sql`
      INSERT INTO seguimiento_gantt_subactividades
        (seguimiento_id, tipo, orden, actividad, descripcion, sub_actividad, meta, unidad, meses, plan_meses, ejecutado_meses)
      SELECT r.seguimiento_id, r.tipo, r.orden, r.actividad, r.descripcion, r.sub_actividad, r.meta, r.unidad, r.meses, r.plan_meses, r.ejecutado_meses
      FROM jsonb_to_recordset(${JSON.stringify(allRows)}::jsonb)
        AS r(seguimiento_id integer, tipo text, orden integer, actividad text, descripcion text, sub_actividad text, meta numeric, unidad text, meses jsonb, plan_meses jsonb, ejecutado_meses jsonb)
    `;
  }

  await sql`UPDATE seguimiento_config SET formato = 'gantt_mensual' WHERE seguimiento_id = ${seguimientoId}`;

  return {
    rowsImported: fisico.subactividades.length,
    formato: 'gantt_mensual' as const,
    tieneFinanciero: !!financiero,
  };
}

async function importSeguimiento(sql: SqlClient, seguimientoId: number) {
  const [config] = (await sql`
    SELECT proyecto_id AS "projectId", spreadsheet_id AS "spreadsheetId", cronograma_gid AS "cronogramaGid"
    FROM seguimiento_config WHERE seguimiento_id = ${seguimientoId}
  `) as any[];
  if (!config) throw new Error('Esta hoja de seguimiento ya no existe.');
  if (!config.spreadsheetId) {
    throw new Error('Esta hoja todavía no tiene un archivo vinculado.');
  }
  const projectId = config.projectId;

  const accessToken = await getConnectedAccessToken(sql);
  if (!accessToken) throw new Error('Conecta una cuenta de Google (Fuentes Drive) para poder leer el archivo.');

  // El archivo vinculado puede ser una Hoja de Google nativa (se lee con la
  // API de Sheets, ubicando pestañas por gid/nombre) o un .xlsx subido tal
  // cual a Drive (la API de Sheets lo rechaza -- se descarga y se lee con
  // ExcelJS, ubicando pestañas solo por nombre ya que un .xlsx no tiene gid).
  const fileMeta = await getDriveFileMeta(accessToken, config.spreadsheetId);

  let sheetTitle: string;
  let getCronogramaGridWithBackgrounds: () => Promise<SheetCell[][]>;
  let getValues: (tabName: string) => Promise<SheetValue[][]>;
  // Solo para el formato "Gantt mensual" (ver más abajo): busca una pestaña
  // hermana por coincidencia de nombre (ej. "GANTT FINANCIERO"), sin hacer
  // falta que el usuario la seleccione -- devuelve null si no existe.
  let findSiblingValues: (namePattern: string) => Promise<SheetValue[][] | null>;

  if (fileMeta.mimeType === GOOGLE_SHEETS_MIME) {
    if (!config.cronogramaGid) {
      throw new Error('Esta hoja todavía no tiene seleccionada la pestaña del cronograma. Usa "Cambiar hoja".');
    }
    sheetTitle = await getSheetTitleByGid(accessToken, config.spreadsheetId, config.cronogramaGid);
    getCronogramaGridWithBackgrounds = () => getSheetGridWithBackgrounds(accessToken, config.spreadsheetId, sheetTitle);
    getValues = (tabName) => getSheetValues(accessToken, config.spreadsheetId, tabName);
    findSiblingValues = async (pattern) => {
      const tabs = await listSheetTabs(accessToken, config.spreadsheetId);
      const match = tabs.find((t) => t.name.toLowerCase().includes(pattern));
      return match ? getSheetValues(accessToken, config.spreadsheetId, match.name) : null;
    };
  } else if (isExcelMimeType(fileMeta.mimeType)) {
    const buffer = await downloadDriveFileBuffer(accessToken, config.spreadsheetId);
    const workbook = await loadExcelWorkbook(buffer);
    // Un .xlsx no tiene "gid" -- si el usuario ya eligió una pestaña a mano
    // (con el selector de "Cambiar hoja"), cronograma_gid guarda su NOMBRE.
    // Si no, se intenta detectar una pestaña llamada "Cronograma" por defecto.
    const cronogramaSheet = findExcelSheetByName(workbook, config.cronogramaGid || 'Cronograma');
    sheetTitle = cronogramaSheet.name;
    getCronogramaGridWithBackgrounds = async () => getExcelGridWithBackgrounds(cronogramaSheet);
    getValues = async (tabName) => getExcelValues(findExcelSheetByName(workbook, tabName));
    findSiblingValues = async (pattern) => {
      const match = workbook.worksheets.find((ws) => ws.name.toLowerCase().includes(pattern));
      return match ? getExcelValues(match) : null;
    };
  } else {
    throw new Error(
      `El archivo vinculado ("${fileMeta.name}") no es ni una Hoja de Google ni un Excel (.xlsx) -- vuelve a vincularlo con "Cambiar hoja".`,
    );
  }

  // Formato "Gantt mensual" (ej. San Jacinto: Plan/Ejecutado por mes y por
  // subactividad, agrupadas por Actividad) -- muy distinto del Cronograma
  // por día + Insumos/Abono/etc. de siempre. Se detecta solo, sin que el
  // usuario tenga que elegir el formato a mano: si la pestaña seleccionada
  // calza con esa forma, se usa ese camino completo (incluyendo
  // GANTT FINANCIERO si existe una pestaña hermana) y no se tocan las demás
  // pestañas fijas (Insumos Detalle, Abono, etc.), que en este formato ni
  // siquiera existen.
  const cronogramaValues = await getValues(sheetTitle);
  const ganttFisico = parseGanttMensual(cronogramaValues);
  if (ganttFisico) {
    return await importGanttMensual(sql, seguimientoId, ganttFisico, findSiblingValues);
  }

  const cronogramaGrid = await getCronogramaGridWithBackgrounds();
  const parsedCronograma = parseCronograma(cronogramaGrid);
  if (parsedCronograma.rows.length === 0) {
    throw new Error(
      `La pestaña "${sheetTitle}" no tiene la estructura esperada: no se encontró una fila con encabezado "Sub Actividad" ni columnas de día (1-31). Verifica que sea la pestaña correcta del cronograma con "Cambiar hoja".`,
    );
  }

  const referenciaGrid = await getValues(SEGUIMIENTO_SHEET_NAMES.referenciaLineas);
  const referencia = parseReferenciaLineas(referenciaGrid);

  const insumosGrid = await getValues(SEGUIMIENTO_SHEET_NAMES.insumosDetalle);
  const { compra, entrega, detalle: insumosDetalleRows } = parseInsumosDetalle(insumosGrid);

  const abonoGrid = await getValues(SEGUIMIENTO_SHEET_NAMES.abono);
  const abono = parseAbono(abonoGrid);

  const mvGrid = await getValues(SEGUIMIENTO_SHEET_NAMES.materialVegetal);
  const materialVegetal = parseMaterialVegetal(mvGrid);

  const entregaInsumosGrid = await getValues(SEGUIMIENTO_SHEET_NAMES.entregaInsumos);
  const entregaInsumos = parseEntregaInsumos(entregaInsumosGrid);

  const estimadaGrid = await getValues(SEGUIMIENTO_SHEET_NAMES.entregaEstimada);
  const proyeccion = parseEntregaEstimada(estimadaGrid);

  const beneficiariosGrid = await getValues(SEGUIMIENTO_SHEET_NAMES.beneficiarios);
  const kpis = parseBeneficiariosKpis(beneficiariosGrid);

  // --- Persistencia: se limpia lo de ESTA hoja (no todo el proyecto, otras
  // hojas del mismo proyecto no se tocan) y se reinserta desde cero. ---
  await sql`DELETE FROM seguimiento_cronograma_filas WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_referencia_lineas WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_linea_pistas WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_proyeccion WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_kpis WHERE seguimiento_id = ${seguimientoId}`;
  await sql`DELETE FROM seguimiento_insumos_detalle WHERE seguimiento_id = ${seguimientoId}`;

  let orden = 0;
  for (const row of parsedCronograma.rows) {
    const inserted = await sql`
      INSERT INTO seguimiento_cronograma_filas
        (proyecto_id, seguimiento_id, orden, sub_actividad, concepto, total_toneladas, toneladas_riego_abono, observaciones, es_resumen)
      VALUES (${projectId}, ${seguimientoId}, ${orden}, ${row.subActividad}, ${row.concepto}, ${row.totalToneladas}, ${row.toneladasRiegoAbono}, ${row.observaciones}, ${row.isResumen})
      RETURNING fila_id AS id
    `;
    const filaId = inserted[0].id;
    for (const segment of row.segments) {
      await sql`
        INSERT INTO seguimiento_cronograma_segmentos (fila_id, fecha_inicio, fecha_fin, color)
        VALUES (${filaId}, ${segment.start}, ${segment.end}, ${segment.color})
      `;
    }
    orden++;
  }

  for (const [sub, linea] of Object.entries(referencia)) {
    await sql`
      INSERT INTO seguimiento_referencia_lineas (proyecto_id, seguimiento_id, sub_actividad, linea_productiva)
      VALUES (${projectId}, ${seguimientoId}, ${sub}, ${linea})
    `;
  }

  const insertPista = async (pista: string, byLinea: Record<string, PistaAgg>) => {
    for (const [linea, agg] of Object.entries(byLinea)) {
      await sql`
        INSERT INTO seguimiento_linea_pistas
          (proyecto_id, seguimiento_id, linea_productiva, pista, fecha_inicio, fecha_fin, cantidad_total, cantidad_entregada, toneladas_total, hectareas)
        VALUES (${projectId}, ${seguimientoId}, ${linea}, ${pista}, ${agg.fechaInicio}, ${agg.fechaFin}, ${agg.total}, ${agg.entregado}, ${agg.toneladas}, ${agg.hectareas})
      `;
    }
  };
  await insertPista('proveeduria_compra', compra);
  await insertPista('proveeduria_entrega', entrega);
  await insertPista('entrega_abono', abono);
  await insertPista('entrega_material_vegetal', materialVegetal);
  await insertPista('entrega_insumos', entregaInsumos);

  for (const [sub, p] of Object.entries(proyeccion)) {
    await sql`
      INSERT INTO seguimiento_proyeccion (proyecto_id, seguimiento_id, sub_actividad, fecha_inicio, fecha_fin, dias_entrega, beneficiarios_por_dia, total_toneladas_kit)
      VALUES (${projectId}, ${seguimientoId}, ${sub}, ${p.fechaInicio}, ${p.fechaFin}, ${p.diasEntrega}, ${p.beneficiariosPorDia}, ${p.totalToneladasKit})
    `;
  }

  const kpiEntries: [string, Kpi][] = [['insumo', kpis.insumo], ['abono', kpis.abono], ['material_vegetal', kpis.materialVegetal]];
  for (const [tipo, k] of kpiEntries) {
    await sql`INSERT INTO seguimiento_kpis (proyecto_id, seguimiento_id, tipo, total, avance) VALUES (${projectId}, ${seguimientoId}, ${tipo}, ${k.total}, ${k.avance})`;
  }

  // "Ver insumos": el detalle renglón por renglón, para el panel expandible
  // de cada tarjeta (igual que en el Apps Script original).
  for (const r of insumosDetalleRows) {
    await sql`
      INSERT INTO seguimiento_insumos_detalle
        (proyecto_id, seguimiento_id, linea_productiva, insumo, unidad, componente, proceso, cantidad, beneficiarios, fecha_compra, fecha_entrega, nota_entrega, llego, estado, tanda)
      VALUES (${projectId}, ${seguimientoId}, ${r.linea}, ${r.insumo}, ${r.unidad}, ${r.componente}, ${r.proceso}, ${r.cantidad}, ${r.beneficiarios}, ${r.fechaCompra}, ${r.fechaEntrega}, ${r.notaEntrega}, ${r.llego}, ${r.estado}, ${r.tanda})
    `;
  }

  return {
    rowsImported: parsedCronograma.rows.length,
    lineasDetectadas: Object.keys(referencia).length,
    kpis,
    // Diagnóstico por hoja: cuántas filas de datos trajo cada pestaña y cuántas
    // líneas productivas distintas se lograron mapear de ahí — así, si algo sale
    // en 0, se ve de inmediato cuál pestaña está vacía o mal nombrada, en vez de
    // un "importado con éxito" que esconde el problema.
    detalle: {
      referenciaSubActividadLinea: { filasLeidas: Math.max(referenciaGrid.length - 1, 0), lineasMapeadas: Object.keys(referencia).length },
      insumosDetalle: { filasLeidas: Math.max(insumosGrid.length - 1, 0), lineasConDatos: new Set([...Object.keys(compra), ...Object.keys(entrega)]).size },
      abono: { filasLeidas: Math.max(abonoGrid.length - 1, 0), lineasConDatos: Object.keys(abono).length },
      materialVegetal: { filasLeidas: Math.max(mvGrid.length - 1, 0), lineasConDatos: Object.keys(materialVegetal).length },
      entregaInsumos: { filasLeidas: Math.max(entregaInsumosGrid.length - 1, 0), lineasConDatos: Object.keys(entregaInsumos).length },
      entregaEstimadaManual: { filasLeidas: Math.max(estimadaGrid.length - 1, 0), subActividadesConDatos: Object.keys(proyeccion).length },
      beneficiarios: { filasLeidas: Math.max(beneficiariosGrid.length - 1, 0), kpis },
    },
  };
}

// Barrido periódico: recorre todos los proyectos que tienen una hoja de
// seguimiento vinculada y reimporta cada una, para que Neon quede al día con
// lo que el equipo va cargando en Google Sheets sin depender de que un admin
// entre a darle "Importar" a mano.
async function importAllCronogramas(sql: SqlClient) {
  const configs = (await sql`
    SELECT seguimiento_id AS "seguimientoId" FROM seguimiento_config WHERE spreadsheet_id IS NOT NULL
  `) as any[];
  let imported = 0;
  let failed = 0;
  for (const config of configs) {
    try {
      await importSeguimiento(sql, config.seguimientoId);
      await sql`UPDATE seguimiento_config SET ultima_importacion = NOW(), ultimo_error = NULL WHERE seguimiento_id = ${config.seguimientoId}`;
      imported++;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No fue posible importar el cronograma.';
      await sql`UPDATE seguimiento_config SET ultimo_error = ${message} WHERE seguimiento_id = ${config.seguimientoId}`;
      failed++;
    }
  }
  return { sheetsChecked: configs.length, imported, failed };
}

async function handler(
  request: VercelRequest,
  response: VercelResponse,
) {
  if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'PATCH' && request.method !== 'DELETE') {
    return response.status(405).json({
      data: null,
      meta: {},
      errors: ['Método no permitido.'],
    });
  }

  try {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl?.trim()) {
      return response.status(503).json({
        data: null,
        meta: {},
        errors: ['DATABASE_URL no está configurada en Vercel.'],
      });
    }

    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(databaseUrl);

    const cronSecret = process.env.CRON_SECRET;
    const isCronRequest = request.method === 'GET' && !!cronSecret && request.headers.authorization === `Bearer ${cronSecret}`;
    if (isCronRequest) {
      const force = request.query.force === 'true' || request.query.force === '1';
      const gate = await getSweepGate(sql, 'importacion_cronograma', force);
      if (!gate.run) {
        return response.status(200).json({ data: { skipped: true, reason: gate.reason }, meta: {}, errors: [] });
      }
      try {
        const result = await importAllCronogramas(sql);
        await recordSweepRun(sql, 'importacion_cronograma', true, result);
        return response.status(200).json({ data: result, meta: {}, errors: [] });
      } catch (error) {
        await recordSweepRun(sql, 'importacion_cronograma', false, { error: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    }

    // Tarjetas de % de avance del Dashboard: mismo dato que las 3 tarjetas de
    // Seguimiento, pero sumado entre todos los proyectos que tengan KPIs.
    if (request.method === 'GET' && request.query.seguimiento === 'kpisResumen') {
      const kpiProjectId = request.query.projectId ? Number(request.query.projectId) : null;
      const kpiAccessibleIds = await getAccessibleProjectIds(request, sql);
      if (kpiAccessibleIds !== 'all' && kpiAccessibleIds.length === 0) {
        return response.status(401).json({ data: null, meta: {}, errors: ['Debes iniciar sesión para ver los KPIs.'] });
      }
      if (kpiProjectId !== null && kpiAccessibleIds !== 'all' && !kpiAccessibleIds.includes(kpiProjectId)) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const kpiRows = (await sql`
        SELECT tipo, SUM(total) AS total, SUM(avance) AS avance
        FROM seguimiento_kpis
        WHERE ${kpiProjectId === null} OR proyecto_id = ${kpiProjectId}
        GROUP BY tipo
      `) as any[];
      const kpis: Record<string, { total: number; avance: number }> = {};
      kpiRows.forEach((k: any) => { kpis[k.tipo] = { total: toNumOrNull(k.total) ?? 0, avance: toNumOrNull(k.avance) ?? 0 }; });
      return response.status(200).json({ data: kpis, meta: {}, errors: [] });
    }

    // Lista las hojas configuradas para un proyecto (puede haber varias, ej.
    // San Jacinto con una por contrato/fase) -- el frontend arma el selector
    // con esto antes de pedir los datos pesados de ninguna en particular.
    if (request.method === 'GET' && request.query.seguimiento === 'listaHojas') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const sheets = await listSeguimientoSheets(sql, projectId);
      return response.status(200).json({ data: sheets, meta: { total: sheets.length }, errors: [] });
    }

    // Lista las pestañas del archivo (Hoja de Google o Excel) ya vinculado a
    // una hoja de seguimiento, para que el usuario elija a mano cuál es la
    // del cronograma -- no todas las fuentes la llaman literalmente
    // "Cronograma" (ej. "GANTT Fisico"), así que no basta con adivinar.
    if (request.method === 'GET' && request.query.seguimiento === 'listaPestanas') {
      const seguimientoId = Number(request.query.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }
      const [config] = (await sql`
        SELECT proyecto_id AS "projectId", spreadsheet_id AS "spreadsheetId" FROM seguimiento_config WHERE seguimiento_id = ${seguimientoId}
      `) as any[];
      if (config?.projectId && !(await hasProjectAccess(request, sql, Number(config.projectId)))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      if (!config?.spreadsheetId) {
        return response.status(400).json({ data: null, meta: {}, errors: ['Esta hoja todavía no tiene un archivo vinculado.'] });
      }
      const accessToken = await getConnectedAccessToken(sql);
      if (!accessToken) {
        return response.status(400).json({ data: null, meta: {}, errors: ['Conecta una cuenta de Google (Fuentes Drive) para poder leer el archivo.'] });
      }
      try {
        const fileMeta = await getDriveFileMeta(accessToken, config.spreadsheetId);
        let tabs: SheetTab[];
        if (fileMeta.mimeType === GOOGLE_SHEETS_MIME) {
          tabs = await listSheetTabs(accessToken, config.spreadsheetId);
        } else if (isExcelMimeType(fileMeta.mimeType)) {
          const buffer = await downloadDriveFileBuffer(accessToken, config.spreadsheetId);
          const workbook = await loadExcelWorkbook(buffer);
          tabs = workbook.worksheets.map((ws) => ({ id: ws.name, name: ws.name }));
        } else {
          return response.status(400).json({
            data: null, meta: {},
            errors: [`El archivo vinculado ("${fileMeta.name}") no es ni una Hoja de Google ni un Excel (.xlsx).`],
          });
        }
        return response.status(200).json({ data: tabs, meta: { total: tabs.length }, errors: [] });
      } catch (error) {
        const message = toClientErrorMessage(error, 'No fue posible listar las pestañas del archivo.');
        return response.status(502).json({ data: null, meta: {}, errors: [message] });
      }
    }

    if (request.method === 'GET' && request.query.seguimiento === 'cronograma') {
      const seguimientoId = Number(request.query.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }
      if (!(await hasSeguimientoAccess(request, sql, seguimientoId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const data = await fetchSeguimiento(sql, seguimientoId);
      return response.status(200).json({ data, meta: {}, errors: [] });
    }

    // Datos del formato "Gantt mensual" (ver importGanttMensual) -- se pide
    // aparte de "cronograma" porque solo aplica cuando config.formato es
    // 'gantt_mensual'.
    if (request.method === 'GET' && request.query.seguimiento === 'gantt') {
      const seguimientoId = Number(request.query.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }
      if (!(await hasSeguimientoAccess(request, sql, seguimientoId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = (await sql`
        SELECT tipo, orden, actividad, descripcion, sub_actividad AS "subActividad", meta, unidad,
          meses, plan_meses AS "plan", ejecutado_meses AS "ejecutado"
        FROM seguimiento_gantt_subactividades WHERE seguimiento_id = ${seguimientoId} ORDER BY tipo ASC, orden ASC
      `) as any[];
      const toSubactividad = (r: any) => ({
        actividad: r.actividad, descripcion: r.descripcion, subActividad: r.subActividad,
        meta: toNumOrNull(r.meta) ?? 0, unidad: r.unidad,
        plan: (r.plan as number[]).map((v) => toNumOrNull(v) ?? 0),
        ejecutado: (r.ejecutado as number[]).map((v) => toNumOrNull(v) ?? 0),
      });
      const fisicoRows = rows.filter((r) => r.tipo === 'fisico');
      const financieroRows = rows.filter((r) => r.tipo === 'financiero');
      const resumenRow = rows.find((r) => r.tipo === 'resumen');
      const data = {
        meses: (fisicoRows[0]?.meses || financieroRows[0]?.meses || []) as string[],
        fisico: fisicoRows.map(toSubactividad),
        financiero: financieroRows.length > 0 ? financieroRows.map(toSubactividad) : null,
        resumenFinanciero: resumenRow
          ? {
              totalPlanificado: toNumOrNull(resumenRow.meta) ?? 0,
              planificadoAcumulado: (resumenRow.plan as number[]).map((v) => toNumOrNull(v) ?? 0),
              ejecutadoAcumulado: (resumenRow.ejecutado as number[]).map((v) => toNumOrNull(v) ?? 0),
            }
          : null,
      };
      return response.status(200).json({ data, meta: {}, errors: [] });
    }

    // "Ver insumos": bajo demanda por línea, para no traer las ~900 filas de
    // Insumos Detalle en la carga principal de Seguimiento.
    if (request.method === 'GET' && request.query.seguimiento === 'insumos') {
      const seguimientoId = Number(request.query.seguimientoId);
      const linea = typeof request.query.linea === 'string' ? request.query.linea : '';
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0 || !linea) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento y la línea productiva son obligatorios.'] });
      }
      if (!(await hasSeguimientoAccess(request, sql, seguimientoId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const insumos = (await sql`
        SELECT insumo, unidad, componente, proceso, cantidad, beneficiarios,
          TO_CHAR(fecha_compra, 'YYYY-MM-DD') AS "fechaCompra", TO_CHAR(fecha_entrega, 'YYYY-MM-DD') AS "fechaEntrega",
          nota_entrega AS "notaEntrega", llego, estado, tanda
        FROM seguimiento_insumos_detalle
        WHERE seguimiento_id = ${seguimientoId} AND linea_productiva = ${linea}
        ORDER BY insumo_id ASC
      `) as any[];
      return response.status(200).json({ data: insumos, meta: { total: insumos.length }, errors: [] });
    }

    // Crea una hoja de seguimiento NUEVA para un proyecto -- un proyecto
    // puede tener varias (ej. una por contrato/fase, todas con el mismo
    // formato). spreadsheetId/cronogramaGid/driveFolderUrl son opcionales
    // acá: se puede crear "en blanco" (solo el nombre) y vincular la hoja
    // de cálculo después con "Cambiar hoja".
    if (request.method === 'POST' && request.body?.kind === 'seguimientoCreateSheet') {
      if (!(await canEditModuleRequest(request, sql, 'seguimiento'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Seguimiento.'] });
      }
      const projectId = Number(request.body?.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      const nombre = String(request.body?.nombre ?? '').trim() || 'Principal';
      const { spreadsheetId, cronogramaGid, driveFolderUrl } = request.body ?? {};
      const vincularTodos = Boolean(request.body?.vincularTodos);

      // Si viene ligada a un informe específico (mutuamente excluyente con
      // vincularTodos), confirma que de verdad es de ESTE proyecto y que ya
      // está entregado -- no basta con confiar en lo que mandó el frontend
      // (mismo criterio de "entregado" que ya usa groupReportsByStep en el
      // frontend: flujo completado o estado Enviado).
      let informeId: number | null = null;
      if (!vincularTodos) {
        const rawInformeId = request.body?.informeId;
        if (rawInformeId !== undefined && rawInformeId !== null && rawInformeId !== '') {
          const parsedInformeId = Number(rawInformeId);
          if (!Number.isInteger(parsedInformeId) || parsedInformeId <= 0) {
            return response.status(400).json({ data: null, meta: {}, errors: ['El id del informe no es válido.'] });
          }
          if (!(await isInformeEntregadoDelProyecto(sql, parsedInformeId, projectId))) {
            return response.status(400).json({ data: null, meta: {}, errors: ['Ese informe no corresponde a este proyecto o todavía no está entregado.'] });
          }
          informeId = parsedInformeId;
        }
      }

      const rows = await sql`
        INSERT INTO seguimiento_config (proyecto_id, nombre, spreadsheet_id, cronograma_gid, drive_folder_url, informe_id, vincula_todos_informes)
        VALUES (
          ${projectId}, ${nombre},
          ${spreadsheetId ? String(spreadsheetId).trim() : null}, ${cronogramaGid ? String(cronogramaGid).trim() : null},
          ${driveFolderUrl ? String(driveFolderUrl).trim() : null}, ${informeId}, ${vincularTodos}
        )
        RETURNING seguimiento_id AS "seguimientoId", nombre, spreadsheet_id AS "spreadsheetId", cronograma_gid AS "cronogramaGid"
      `;
      let attached = false;
      let attachedCount = 0;
      if (spreadsheetId) {
        if (vincularTodos) {
          attachedCount = await attachSeguimientoToAllDelivered(sql, projectId, nombre, String(spreadsheetId).trim());
          attached = attachedCount > 0;
        } else if (informeId) {
          await attachSeguimientoToInforme(sql, informeId, nombre, String(spreadsheetId).trim());
          attached = true;
          attachedCount = 1;
        }
      }
      return response.status(201).json({ data: { ...rows[0], attached, attachedCount }, meta: {}, errors: [] });
    }

    // Asigna (o reasigna) el informe de una hoja YA EXISTENTE -- para las
    // creadas antes de que esto fuera obligatorio, para corregir una mal
    // asignada, o para pasarla a modo "vincular a TODOS los informes" (y
    // viceversa). Si la hoja ya tiene un archivo vinculado, ese link se
    // adjunta de una vez según el nuevo modo (si no cambió nada respecto a
    // lo que ya tenía, no se repite el adjunto).
    if (request.method === 'POST' && request.body?.kind === 'seguimientoAsignarInforme') {
      if (!(await canEditModuleRequest(request, sql, 'seguimiento'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Seguimiento.'] });
      }
      const seguimientoId = Number(request.body?.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }
      const vincularTodos = Boolean(request.body?.vincularTodos);

      const [before] = (await sql`
        SELECT proyecto_id AS "projectId", nombre, spreadsheet_id AS "spreadsheetId", informe_id AS "informeId",
          vincula_todos_informes AS "vinculaTodosInformes"
        FROM seguimiento_config WHERE seguimiento_id = ${seguimientoId}
      `) as any[];
      if (!before) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Esa hoja de seguimiento ya no existe.'] });
      }

      if (vincularTodos) {
        await sql`UPDATE seguimiento_config SET vincula_todos_informes = TRUE, informe_id = NULL WHERE seguimiento_id = ${seguimientoId}`;
        let attachedCount = 0;
        // Solo adjunta retroactivamente si ANTES no estaba en este modo --
        // si ya lo estaba, esto es solo un re-guardado sin cambios reales.
        if (!before.vinculaTodosInformes && before.spreadsheetId) {
          attachedCount = await attachSeguimientoToAllDelivered(sql, Number(before.projectId), before.nombre, before.spreadsheetId);
        }
        return response.status(200).json({ data: { seguimientoId, vincularTodos: true, attached: attachedCount > 0, attachedCount }, meta: {}, errors: [] });
      }

      const parsedInformeId = Number(request.body?.informeId);
      if (!Number.isInteger(parsedInformeId) || parsedInformeId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del informe es obligatorio.'] });
      }
      if (!(await isInformeEntregadoDelProyecto(sql, parsedInformeId, Number(before.projectId)))) {
        return response.status(400).json({ data: null, meta: {}, errors: ['Ese informe no corresponde a este proyecto o todavía no está entregado.'] });
      }

      await sql`UPDATE seguimiento_config SET informe_id = ${parsedInformeId}, vincula_todos_informes = FALSE WHERE seguimiento_id = ${seguimientoId}`;

      let attached = false;
      if (before.spreadsheetId && (before.vinculaTodosInformes || Number(before.informeId) !== parsedInformeId)) {
        await attachSeguimientoToInforme(sql, parsedInformeId, before.nombre, before.spreadsheetId);
        attached = true;
      }
      return response.status(200).json({ data: { seguimientoId, informeId: parsedInformeId, attached }, meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.seguimiento === 'hoja') {
      if (!(await isAdminRequest(request, sql))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['Solo un administrador puede eliminar una hoja de seguimiento.'] });
      }
      const seguimientoId = Number(request.query.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM seguimiento_config WHERE seguimiento_id = ${seguimientoId} RETURNING seguimiento_id AS id`;
      if (!deleted[0]) return response.status(404).json({ data: null, meta: {}, errors: ['Esa hoja de seguimiento ya no existe.'] });
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'seguimientoInsumosColumnas') {
      if (!(await isAdminRequest(request, sql))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['Solo un administrador puede configurar las columnas visibles.'] });
      }
      const seguimientoId = Number(request.body?.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }
      const columnas = request.body?.columnas;
      if (columnas !== null && !Array.isArray(columnas)) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El listado de columnas debe ser un arreglo o null.'] });
      }
      const columnasJson = columnas === null ? null : JSON.stringify(columnas.map((c: unknown) => String(c)));
      const rows = await sql`
        UPDATE seguimiento_config SET insumos_columnas_visibles = ${columnasJson}::jsonb
        WHERE seguimiento_id = ${seguimientoId}
        RETURNING insumos_columnas_visibles AS "insumosColumnasVisibles"
      `;
      if (rows.length === 0) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Esa hoja de seguimiento ya no existe.'] });
      }
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'seguimientoDriveFolder') {
      if (!(await canEditModuleRequest(request, sql, 'seguimiento'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Seguimiento.'] });
      }
      const seguimientoId = Number(request.body?.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }
      const driveFolderUrl = String(request.body?.driveFolderUrl ?? '').trim();
      if (!driveFolderUrl) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El link de la carpeta de Drive es obligatorio.'] });
      }
      const rows = await sql`
        UPDATE seguimiento_config SET drive_folder_url = ${driveFolderUrl}
        WHERE seguimiento_id = ${seguimientoId}
        RETURNING drive_folder_url AS "driveFolderUrl"
      `;
      if (rows.length === 0) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Esa hoja de seguimiento ya no existe.'] });
      }
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'POST' && (request.body?.kind === 'importCronograma' || request.body?.kind === 'seguimientoConfig')) {
      if (!(await canEditModuleRequest(request, sql, 'seguimiento'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Seguimiento.'] });
      }
      const seguimientoId = Number(request.body?.seguimientoId);
      if (!Number.isInteger(seguimientoId) || seguimientoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la hoja de seguimiento es obligatorio.'] });
      }

      if (request.body.kind === 'seguimientoConfig') {
        const { spreadsheetId, cronogramaGid } = request.body ?? {};
        if (!spreadsheetId) {
          return response.status(400).json({ data: null, meta: {}, errors: ['El id o link del archivo es obligatorio.'] });
        }

        // Si esta hoja todavía no tenía spreadsheet_id, es la primera vez
        // que se vincula -- ahí (y solo ahí) se adjunta al informe (o a
        // todos los entregados, si está en ese modo). Sin este chequeo,
        // cambiar de pestaña (handleSelectTab reenvía el mismo
        // spreadsheetId con otro gid) la adjuntaría de nuevo cada vez.
        const [before] = (await sql`
          SELECT spreadsheet_id AS "spreadsheetId", informe_id AS "informeId", nombre,
            proyecto_id AS "projectId", vincula_todos_informes AS "vinculaTodosInformes"
          FROM seguimiento_config WHERE seguimiento_id = ${seguimientoId}
        `) as any[];
        if (!before) {
          return response.status(404).json({ data: null, meta: {}, errors: ['Esa hoja de seguimiento ya no existe.'] });
        }
        const isFirstLink = !before.spreadsheetId;

        // El gid solo aplica a Hojas de Google (un .xlsx de Drive no tiene
        // ese concepto -- su pestaña del cronograma se ubica por nombre).
        const rows = await sql`
          UPDATE seguimiento_config SET spreadsheet_id = ${String(spreadsheetId).trim()}, cronograma_gid = ${cronogramaGid ? String(cronogramaGid).trim() : null}
          WHERE seguimiento_id = ${seguimientoId}
          RETURNING spreadsheet_id AS "spreadsheetId", cronograma_gid AS "cronogramaGid"
        `;
        let attached = false;
        let attachedCount = 0;
        if (isFirstLink && before.vinculaTodosInformes) {
          attachedCount = await attachSeguimientoToAllDelivered(sql, Number(before.projectId), before.nombre, String(spreadsheetId).trim());
          attached = attachedCount > 0;
        } else if (isFirstLink && before.informeId) {
          await attachSeguimientoToInforme(sql, Number(before.informeId), before.nombre, String(spreadsheetId).trim());
          attached = true;
          attachedCount = 1;
        }
        return response.status(200).json({ data: { ...rows[0], attached, attachedCount }, meta: {}, errors: [] });
      }

      try {
        const result = await importSeguimiento(sql, seguimientoId);
        await sql`UPDATE seguimiento_config SET ultima_importacion = NOW(), ultimo_error = NULL WHERE seguimiento_id = ${seguimientoId}`;
        return response.status(200).json({ data: result, meta: {}, errors: [] });
      } catch (error) {
        const message = toClientErrorMessage(error, 'No fue posible importar el seguimiento.');
        await sql`UPDATE seguimiento_config SET ultimo_error = ${message} WHERE seguimiento_id = ${seguimientoId}`;
        return response.status(502).json({ data: null, meta: {}, errors: [message] });
      }
    }

    // Modificatorios del contrato (adiciones, prórrogas, suspensiones) --
    // van antes de los genéricos de abajo porque usan los mismos métodos
    // HTTP, distinguidos por kind/query.
    if (request.method === 'GET' && request.query.modificatorios === 'list') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = await sql`
        SELECT modificatorio_id AS id, proyecto_id AS "proyectoId", numero, tipo,
          TO_CHAR(fecha_inicial, 'YYYY-MM-DD') AS "fechaInicial", TO_CHAR(fecha_final, 'YYYY-MM-DD') AS "fechaFinal",
          valor_inicial AS "valorInicial", valor_actual AS "valorActual", titulo, nota
        FROM proyecto_modificatorios WHERE proyecto_id = ${projectId}
        ORDER BY fecha_inicial ASC NULLS LAST, modificatorio_id ASC
      `;
      return response.status(200).json({ data: rows, meta: { total: rows.length }, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'modificatorioCreate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { projectId, numero, tipo, fechaInicial, fechaFinal, valorInicial, valorActual, titulo, nota } = request.body?.data ?? {};
      const pid = Number(projectId);
      if (!Number.isInteger(pid) || pid <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!numero || !String(numero).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El número del modificatorio es obligatorio.'] });
      }
      if (!tipo || !String(tipo).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El tipo del modificatorio es obligatorio.'] });
      }
      const rows = await sql`
        INSERT INTO proyecto_modificatorios
          (proyecto_id, numero, tipo, fecha_inicial, fecha_final, valor_inicial, valor_actual, titulo, nota)
        VALUES (
          ${pid}, ${String(numero).trim()}, ${String(tipo).trim()},
          ${fechaInicial || null}, ${fechaFinal || null},
          ${valorInicial === undefined || valorInicial === null || valorInicial === '' ? null : Number(valorInicial)},
          ${valorActual === undefined || valorActual === null || valorActual === '' ? null : Number(valorActual)},
          ${titulo || null}, ${nota || null}
        )
        RETURNING modificatorio_id AS id, proyecto_id AS "proyectoId", numero, tipo,
          TO_CHAR(fecha_inicial, 'YYYY-MM-DD') AS "fechaInicial", TO_CHAR(fecha_final, 'YYYY-MM-DD') AS "fechaFinal",
          valor_inicial AS "valorInicial", valor_actual AS "valorActual", titulo, nota
      `;
      return response.status(201).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH' && request.body?.kind === 'modificatorioUpdate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const modId = Number(request.body?.id);
      if (!Number.isInteger(modId) || modId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del modificatorio es obligatorio.'] });
      }
      const current = (await sql`SELECT * FROM proyecto_modificatorios WHERE modificatorio_id = ${modId}`) as any[];
      if (!current[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Modificatorio no encontrado.'] });
      }
      const body = request.body?.data ?? {};
      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const numero = has('numero') ? String(body.numero).trim() : current[0].numero;
      const tipo = has('tipo') ? String(body.tipo).trim() : current[0].tipo;
      const fechaInicial = has('fechaInicial') ? (body.fechaInicial || null) : current[0].fecha_inicial;
      const fechaFinal = has('fechaFinal') ? (body.fechaFinal || null) : current[0].fecha_final;
      const valorInicial = has('valorInicial') ? (body.valorInicial === null || body.valorInicial === '' ? null : Number(body.valorInicial)) : current[0].valor_inicial;
      const valorActual = has('valorActual') ? (body.valorActual === null || body.valorActual === '' ? null : Number(body.valorActual)) : current[0].valor_actual;
      const titulo = has('titulo') ? (body.titulo || null) : current[0].titulo;
      const nota = has('nota') ? (body.nota || null) : current[0].nota;

      const rows = await sql`
        UPDATE proyecto_modificatorios
        SET numero = ${numero}, tipo = ${tipo}, fecha_inicial = ${fechaInicial}, fecha_final = ${fechaFinal},
          valor_inicial = ${valorInicial}, valor_actual = ${valorActual}, titulo = ${titulo}, nota = ${nota}
        WHERE modificatorio_id = ${modId}
        RETURNING modificatorio_id AS id, proyecto_id AS "proyectoId", numero, tipo,
          TO_CHAR(fecha_inicial, 'YYYY-MM-DD') AS "fechaInicial", TO_CHAR(fecha_final, 'YYYY-MM-DD') AS "fechaFinal",
          valor_inicial AS "valorInicial", valor_actual AS "valorActual", titulo, nota
      `;
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.modificatorio) {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const modId = Number(request.query.modificatorio);
      if (!Number.isInteger(modId) || modId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del modificatorio es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM proyecto_modificatorios WHERE modificatorio_id = ${modId} RETURNING modificatorio_id AS id`;
      if (!deleted[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Modificatorio no encontrado.'] });
      }
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    // Partes del Valor (plan de desembolsos): subdivisión manual del Valor
    // del Proyecto en N partes por monto, cada una con concepto, fecha
    // estimada y estado Pendiente/Pagado -- independiente de los informes
    // reales de tipo "Desembolso".
    if (request.method === 'GET' && request.query.valorPartes === 'list') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = await sql`
        SELECT parte_id AS id, proyecto_id AS "proyectoId", numero, concepto, monto, porcentaje,
          TO_CHAR(fecha_estimada, 'YYYY-MM-DD') AS "fechaEstimada", estado
        FROM proyecto_valor_partes WHERE proyecto_id = ${projectId}
        ORDER BY fecha_estimada ASC NULLS LAST, parte_id ASC
      `;
      return response.status(200).json({ data: rows, meta: { total: rows.length }, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'valorParteCreate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { projectId, numero, concepto, monto, porcentaje, fechaEstimada, estado } = request.body?.data ?? {};
      const pid = Number(projectId);
      if (!Number.isInteger(pid) || pid <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!numero || !String(numero).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El número de la parte es obligatorio.'] });
      }
      if (monto === undefined || monto === null || monto === '' || Number.isNaN(Number(monto))) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El monto de la parte es obligatorio.'] });
      }
      if (porcentaje !== undefined && porcentaje !== null && porcentaje !== '' &&
          (Number.isNaN(Number(porcentaje)) || Number(porcentaje) < 0 || Number(porcentaje) > 100)) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El porcentaje debe estar entre 0 y 100.'] });
      }
      const porcentajeValue = porcentaje === undefined || porcentaje === null || porcentaje === '' ? null : Number(porcentaje);
      const rows = await sql`
        INSERT INTO proyecto_valor_partes (proyecto_id, numero, concepto, monto, porcentaje, fecha_estimada, estado)
        VALUES (
          ${pid}, ${String(numero).trim()}, ${concepto || null}, ${Number(monto)}, ${porcentajeValue},
          ${fechaEstimada || null}, ${estado && String(estado).trim() ? String(estado).trim() : 'Pendiente'}
        )
        RETURNING parte_id AS id, proyecto_id AS "proyectoId", numero, concepto, monto, porcentaje,
          TO_CHAR(fecha_estimada, 'YYYY-MM-DD') AS "fechaEstimada", estado
      `;
      return response.status(201).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH' && request.body?.kind === 'valorParteUpdate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const parteId = Number(request.body?.id);
      if (!Number.isInteger(parteId) || parteId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la parte es obligatorio.'] });
      }
      const current = (await sql`SELECT * FROM proyecto_valor_partes WHERE parte_id = ${parteId}`) as any[];
      if (!current[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Parte no encontrada.'] });
      }
      const body = request.body?.data ?? {};
      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const numero = has('numero') ? String(body.numero).trim() : current[0].numero;
      const concepto = has('concepto') ? (body.concepto || null) : current[0].concepto;
      const monto = has('monto') ? Number(body.monto) : current[0].monto;
      if (has('porcentaje') && body.porcentaje !== null && body.porcentaje !== '' &&
          (Number.isNaN(Number(body.porcentaje)) || Number(body.porcentaje) < 0 || Number(body.porcentaje) > 100)) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El porcentaje debe estar entre 0 y 100.'] });
      }
      const porcentaje = has('porcentaje')
        ? (body.porcentaje === null || body.porcentaje === '' ? null : Number(body.porcentaje))
        : current[0].porcentaje;
      const fechaEstimada = has('fechaEstimada') ? (body.fechaEstimada || null) : current[0].fecha_estimada;
      const estado = has('estado') ? String(body.estado).trim() : current[0].estado;

      const rows = await sql`
        UPDATE proyecto_valor_partes
        SET numero = ${numero}, concepto = ${concepto}, monto = ${monto}, porcentaje = ${porcentaje},
          fecha_estimada = ${fechaEstimada}, estado = ${estado}
        WHERE parte_id = ${parteId}
        RETURNING parte_id AS id, proyecto_id AS "proyectoId", numero, concepto, monto, porcentaje,
          TO_CHAR(fecha_estimada, 'YYYY-MM-DD') AS "fechaEstimada", estado
      `;
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.valorParte) {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const parteId = Number(request.query.valorParte);
      if (!Number.isInteger(parteId) || parteId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la parte es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM proyecto_valor_partes WHERE parte_id = ${parteId} RETURNING parte_id AS id`;
      if (!deleted[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Parte no encontrada.'] });
      }
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    // Aportantes: quién financia el precio total del contrato y cuánto
    // aporta cada uno (Gobernación, Cooperación Internacional, Contrapartida,
    // etc.) -- reparte el valor por fuente de financiación, no en el tiempo.
    if (request.method === 'GET' && request.query.aportantes === 'list') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = await sql`
        SELECT aportante_id AS id, proyecto_id AS "proyectoId", nombre, monto
        FROM proyecto_aportantes WHERE proyecto_id = ${projectId}
        ORDER BY aportante_id ASC
      `;
      return response.status(200).json({ data: rows, meta: { total: rows.length }, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'aportanteCreate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { projectId, nombre, monto } = request.body?.data ?? {};
      const pid = Number(projectId);
      if (!Number.isInteger(pid) || pid <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!nombre || !String(nombre).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El nombre del aportante es obligatorio.'] });
      }
      if (monto === undefined || monto === null || monto === '' || Number.isNaN(Number(monto))) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El monto del aportante es obligatorio.'] });
      }
      const rows = await sql`
        INSERT INTO proyecto_aportantes (proyecto_id, nombre, monto)
        VALUES (${pid}, ${String(nombre).trim()}, ${Number(monto)})
        RETURNING aportante_id AS id, proyecto_id AS "proyectoId", nombre, monto
      `;
      return response.status(201).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH' && request.body?.kind === 'aportanteUpdate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const aportanteId = Number(request.body?.id);
      if (!Number.isInteger(aportanteId) || aportanteId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del aportante es obligatorio.'] });
      }
      const current = (await sql`SELECT * FROM proyecto_aportantes WHERE aportante_id = ${aportanteId}`) as any[];
      if (!current[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Aportante no encontrado.'] });
      }
      const body = request.body?.data ?? {};
      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const nombre = has('nombre') ? String(body.nombre).trim() : current[0].nombre;
      const monto = has('monto') ? Number(body.monto) : current[0].monto;

      const rows = await sql`
        UPDATE proyecto_aportantes SET nombre = ${nombre}, monto = ${monto}
        WHERE aportante_id = ${aportanteId}
        RETURNING aportante_id AS id, proyecto_id AS "proyectoId", nombre, monto
      `;
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.aportante) {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const aportanteId = Number(request.query.aportante);
      if (!Number.isInteger(aportanteId) || aportanteId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del aportante es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM proyecto_aportantes WHERE aportante_id = ${aportanteId} RETURNING aportante_id AS id`;
      if (!deleted[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Aportante no encontrado.'] });
      }
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    // Convenios: un proyecto puede tener N convenios, cada uno con su propia
    // lista de participantes (Ejecutor, Cofinanciador, Supervisor,
    // Beneficiario, etc.) y el monto que aporta cada uno.
    if (request.method === 'GET' && request.query.convenios === 'list') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = await sql`
        SELECT convenio_id AS id, proyecto_id AS "proyectoId", numero, nombre
        FROM proyecto_convenios WHERE proyecto_id = ${projectId}
        ORDER BY convenio_id ASC
      `;
      return response.status(200).json({ data: rows, meta: { total: rows.length }, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'convenioCreate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { projectId, numero, nombre } = request.body?.data ?? {};
      const pid = Number(projectId);
      if (!Number.isInteger(pid) || pid <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!numero || !String(numero).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El número del convenio es obligatorio.'] });
      }
      const rows = await sql`
        INSERT INTO proyecto_convenios (proyecto_id, numero, nombre)
        VALUES (${pid}, ${String(numero).trim()}, ${nombre && String(nombre).trim() ? String(nombre).trim() : null})
        RETURNING convenio_id AS id, proyecto_id AS "proyectoId", numero, nombre
      `;
      return response.status(201).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH' && request.body?.kind === 'convenioUpdate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const convenioId = Number(request.body?.id);
      if (!Number.isInteger(convenioId) || convenioId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del convenio es obligatorio.'] });
      }
      const current = (await sql`SELECT * FROM proyecto_convenios WHERE convenio_id = ${convenioId}`) as any[];
      if (!current[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Convenio no encontrado.'] });
      }
      const body = request.body?.data ?? {};
      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const numero = has('numero') ? String(body.numero).trim() : current[0].numero;
      const nombre = has('nombre') ? (body.nombre || null) : current[0].nombre;

      const rows = await sql`
        UPDATE proyecto_convenios SET numero = ${numero}, nombre = ${nombre}
        WHERE convenio_id = ${convenioId}
        RETURNING convenio_id AS id, proyecto_id AS "proyectoId", numero, nombre
      `;
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.convenio) {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const convenioId = Number(request.query.convenio);
      if (!Number.isInteger(convenioId) || convenioId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del convenio es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM proyecto_convenios WHERE convenio_id = ${convenioId} RETURNING convenio_id AS id`;
      if (!deleted[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Convenio no encontrado.'] });
      }
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    // Participantes de un convenio: nombre, rol opcional y monto opcional.
    if (request.method === 'GET' && request.query.convenioParticipantes === 'list') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = await sql`
        SELECT pcp.participante_id AS id, pcp.convenio_id AS "convenioId", pcp.nombre, pcp.rol, pcp.valor
        FROM proyecto_convenio_participantes pcp
        JOIN proyecto_convenios pc ON pc.convenio_id = pcp.convenio_id
        WHERE pc.proyecto_id = ${projectId}
        ORDER BY pcp.participante_id ASC
      `;
      return response.status(200).json({ data: rows, meta: { total: rows.length }, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'convenioParticipanteCreate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { convenioId, nombre, rol, valor } = request.body?.data ?? {};
      const cid = Number(convenioId);
      if (!Number.isInteger(cid) || cid <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del convenio es obligatorio.'] });
      }
      if (!nombre || !String(nombre).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El nombre del participante es obligatorio.'] });
      }
      const rows = await sql`
        INSERT INTO proyecto_convenio_participantes (convenio_id, nombre, rol, valor)
        VALUES (
          ${cid}, ${String(nombre).trim()}, ${rol && String(rol).trim() ? String(rol).trim() : null},
          ${valor === undefined || valor === null || valor === '' ? null : Number(valor)}
        )
        RETURNING participante_id AS id, convenio_id AS "convenioId", nombre, rol, valor
      `;
      return response.status(201).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH' && request.body?.kind === 'convenioParticipanteUpdate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const participanteId = Number(request.body?.id);
      if (!Number.isInteger(participanteId) || participanteId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del participante es obligatorio.'] });
      }
      const current = (await sql`SELECT * FROM proyecto_convenio_participantes WHERE participante_id = ${participanteId}`) as any[];
      if (!current[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Participante no encontrado.'] });
      }
      const body = request.body?.data ?? {};
      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const nombre = has('nombre') ? String(body.nombre).trim() : current[0].nombre;
      const rol = has('rol') ? (body.rol || null) : current[0].rol;
      const valor = has('valor') ? (body.valor === null || body.valor === '' ? null : Number(body.valor)) : current[0].valor;

      const rows = await sql`
        UPDATE proyecto_convenio_participantes SET nombre = ${nombre}, rol = ${rol}, valor = ${valor}
        WHERE participante_id = ${participanteId}
        RETURNING participante_id AS id, convenio_id AS "convenioId", nombre, rol, valor
      `;
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.convenioParticipante) {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const participanteId = Number(request.query.convenioParticipante);
      if (!Number.isInteger(participanteId) || participanteId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del participante es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM proyecto_convenio_participantes WHERE participante_id = ${participanteId} RETURNING participante_id AS id`;
      if (!deleted[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Participante no encontrado.'] });
      }
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    // Contratos: numero/nombre + contratante, contratista y valor fijos --
    // a diferencia de Convenios (arriba), no tiene una lista abierta de
    // participantes.
    if (request.method === 'GET' && request.query.contratos === 'list') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = await sql`
        SELECT contrato_id AS id, proyecto_id AS "proyectoId", numero, nombre, contratante, contratista, valor
        FROM proyecto_contratos WHERE proyecto_id = ${projectId}
        ORDER BY contrato_id ASC
      `;
      return response.status(200).json({ data: rows, meta: { total: rows.length }, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'contratoCreate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { projectId, numero, nombre, contratante, contratista, valor } = request.body?.data ?? {};
      const pid = Number(projectId);
      if (!Number.isInteger(pid) || pid <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!numero || !String(numero).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El número del contrato es obligatorio.'] });
      }
      const rows = await sql`
        INSERT INTO proyecto_contratos (proyecto_id, numero, nombre, contratante, contratista, valor)
        VALUES (
          ${pid}, ${String(numero).trim()}, ${nombre && String(nombre).trim() ? String(nombre).trim() : null},
          ${contratante && String(contratante).trim() ? String(contratante).trim() : null},
          ${contratista && String(contratista).trim() ? String(contratista).trim() : null},
          ${valor === undefined || valor === null || valor === '' ? null : Number(valor)}
        )
        RETURNING contrato_id AS id, proyecto_id AS "proyectoId", numero, nombre, contratante, contratista, valor
      `;
      return response.status(201).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH' && request.body?.kind === 'contratoUpdate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const contratoId = Number(request.body?.id);
      if (!Number.isInteger(contratoId) || contratoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del contrato es obligatorio.'] });
      }
      const current = (await sql`SELECT * FROM proyecto_contratos WHERE contrato_id = ${contratoId}`) as any[];
      if (!current[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Contrato no encontrado.'] });
      }
      const body = request.body?.data ?? {};
      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const numero = has('numero') ? String(body.numero).trim() : current[0].numero;
      const nombre = has('nombre') ? (body.nombre || null) : current[0].nombre;
      const contratante = has('contratante') ? (body.contratante || null) : current[0].contratante;
      const contratista = has('contratista') ? (body.contratista || null) : current[0].contratista;
      const valor = has('valor') ? (body.valor === null || body.valor === '' ? null : Number(body.valor)) : current[0].valor;

      const rows = await sql`
        UPDATE proyecto_contratos
        SET numero = ${numero}, nombre = ${nombre}, contratante = ${contratante}, contratista = ${contratista}, valor = ${valor}
        WHERE contrato_id = ${contratoId}
        RETURNING contrato_id AS id, proyecto_id AS "proyectoId", numero, nombre, contratante, contratista, valor
      `;
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.contrato) {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const contratoId = Number(request.query.contrato);
      if (!Number.isInteger(contratoId) || contratoId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del contrato es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM proyecto_contratos WHERE contrato_id = ${contratoId} RETURNING contrato_id AS id`;
      if (!deleted[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Contrato no encontrado.'] });
      }
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    // Enlaces sueltos del proyecto (carpeta de Drive, acceso directo a un
    // documento o sistema externo) -- pestaña "Enlaces" de Información
    // General, distinto de los adjuntos de un Informe puntual.
    if (request.method === 'GET' && request.query.enlaces === 'list') {
      const projectId = Number(request.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!(await hasProjectAccess(request, sql, projectId))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const rows = await sql`
        SELECT enlace_id AS id, proyecto_id AS "proyectoId", nombre, url
        FROM proyecto_enlaces WHERE proyecto_id = ${projectId}
        ORDER BY enlace_id ASC
      `;
      return response.status(200).json({ data: rows, meta: { total: rows.length }, errors: [] });
    }

    if (request.method === 'POST' && request.body?.kind === 'enlaceCreate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { projectId, nombre, url } = request.body?.data ?? {};
      const pid = Number(projectId);
      if (!Number.isInteger(pid) || pid <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (!nombre || !String(nombre).trim()) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El nombre del enlace es obligatorio.'] });
      }
      if (!url || !/^https?:\/\//.test(String(url).trim())) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El link debe empezar con http:// o https://.'] });
      }
      const rows = await sql`
        INSERT INTO proyecto_enlaces (proyecto_id, nombre, url)
        VALUES (${pid}, ${String(nombre).trim()}, ${String(url).trim()})
        RETURNING enlace_id AS id, proyecto_id AS "proyectoId", nombre, url
      `;
      return response.status(201).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH' && request.body?.kind === 'enlaceUpdate') {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const enlaceId = Number(request.body?.id);
      if (!Number.isInteger(enlaceId) || enlaceId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del enlace es obligatorio.'] });
      }
      const current = (await sql`SELECT * FROM proyecto_enlaces WHERE enlace_id = ${enlaceId}`) as any[];
      if (!current[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Enlace no encontrado.'] });
      }
      const body = request.body?.data ?? {};
      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const nombre = has('nombre') ? String(body.nombre).trim() : current[0].nombre;
      const url = has('url') ? String(body.url).trim() : current[0].url;
      if (!nombre) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El nombre del enlace es obligatorio.'] });
      }
      if (!/^https?:\/\//.test(url)) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El link debe empezar con http:// o https://.'] });
      }

      const rows = await sql`
        UPDATE proyecto_enlaces SET nombre = ${nombre}, url = ${url}
        WHERE enlace_id = ${enlaceId}
        RETURNING enlace_id AS id, proyecto_id AS "proyectoId", nombre, url
      `;
      return response.status(200).json({ data: rows[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE' && request.query.enlace) {
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const enlaceId = Number(request.query.enlace);
      if (!Number.isInteger(enlaceId) || enlaceId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del enlace es obligatorio.'] });
      }
      const deleted = await sql`DELETE FROM proyecto_enlaces WHERE enlace_id = ${enlaceId} RETURNING enlace_id AS id`;
      if (!deleted[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Enlace no encontrado.'] });
      }
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    if (request.method === 'DELETE') {
      // A diferencia de todos los subrecursos de este archivo (modificatorios,
      // convenios, contratos...), borrar el proyecto mismo no pedía ningún
      // permiso -- cualquiera sin sesión podía borrar cualquier proyecto.
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const projectId = Number(request.query.id);

      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({
          data: null,
          meta: {},
          errors: ['El id del proyecto es obligatorio.'],
        });
      }

      const deletedProjects = await sql`
        DELETE FROM proyectos
        WHERE proyecto_id = ${projectId}
        RETURNING proyecto_id AS id
      `;

      if (!deletedProjects[0]) {
        return response.status(404).json({
          data: null,
          meta: {},
          errors: ['Proyecto no encontrado.'],
        });
      }

      return response.status(200).json({
        data: deletedProjects[0],
        meta: {},
        errors: [],
      });
    }

    if (request.method === 'PATCH') {
      // Igual que el DELETE de arriba -- faltaba por completo el chequeo de
      // permiso en el proyecto mismo (sí lo tenían todos sus subrecursos).
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const projectId = Number(request.body?.id);
      const hasStartDate = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'startDate');
      const hasEndDate = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'endDate');
      const { startDate, endDate } = request.body ?? {};

      if (!Number.isInteger(projectId) || projectId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id del proyecto es obligatorio.'] });
      }
      if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        return response.status(400).json({ data: null, meta: {}, errors: ['Fecha de inicio inválida.'] });
      }
      if (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        return response.status(400).json({ data: null, meta: {}, errors: ['Fecha de fin inválida.'] });
      }

      const hasAutoAlerts = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'autoAlertsEnabled');
      const hasActive = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'active');
      const hasObjetivo = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'objetivoGeneral');
      const hasMunicipios = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'municipios');
      const hasSupervisor = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'supervisor');
      const hasValorInicial = Object.prototype.hasOwnProperty.call(request.body ?? {}, 'valorInicial');

      const currentProjects = await sql`
        SELECT fecha_inicio, fecha_fin, alertas_automaticas, activo, objetivo_general, municipios, supervisor, valor_inicial
        FROM proyectos WHERE proyecto_id = ${projectId}
      `;
      if (!currentProjects[0]) {
        return response.status(404).json({ data: null, meta: {}, errors: ['Proyecto no encontrado.'] });
      }

      const nextStartDate = hasStartDate ? (startDate || null) : currentProjects[0].fecha_inicio;
      const nextEndDate = hasEndDate ? (endDate || null) : currentProjects[0].fecha_fin;
      const nextAutoAlerts = hasAutoAlerts ? Boolean(request.body.autoAlertsEnabled) : currentProjects[0].alertas_automaticas;
      const nextActive = hasActive ? Boolean(request.body.active) : currentProjects[0].activo;
      const nextObjetivo = hasObjetivo ? (request.body.objetivoGeneral || null) : currentProjects[0].objetivo_general;
      const nextMunicipios = hasMunicipios ? (request.body.municipios || null) : currentProjects[0].municipios;
      const nextSupervisor = hasSupervisor ? (request.body.supervisor || null) : currentProjects[0].supervisor;
      const nextValorInicial = hasValorInicial
        ? (request.body.valorInicial === null || request.body.valorInicial === '' ? null : Number(request.body.valorInicial))
        : currentProjects[0].valor_inicial;

      const updatedProjects = await sql`
        UPDATE proyectos
        SET fecha_inicio = ${nextStartDate}, fecha_fin = ${nextEndDate}, alertas_automaticas = ${nextAutoAlerts}, activo = ${nextActive},
          objetivo_general = ${nextObjetivo}, municipios = ${nextMunicipios}, supervisor = ${nextSupervisor}, valor_inicial = ${nextValorInicial}
        WHERE proyecto_id = ${projectId}
        RETURNING proyecto_id AS id, TO_CHAR(fecha_inicio, 'YYYY-MM-DD') AS "startDate", TO_CHAR(fecha_fin, 'YYYY-MM-DD') AS "endDate",
          alertas_automaticas AS "autoAlertsEnabled", activo AS active,
          objetivo_general AS "objetivoGeneral", municipios, supervisor, valor_inicial AS "valorInicial"
      `;

      // "Tipos de Informe Aplicables": antes esto solo actualizaba estado
      // local en el navegador y nunca llegaba a la base de datos — se veía
      // "guardado" pero se perdía al recargar. Reemplaza por completo las
      // filas de proyecto_tipo_informe para este proyecto.
      let applicableTypeIds: string[] | undefined;
      if (Object.prototype.hasOwnProperty.call(request.body ?? {}, 'applicableTypeIds')) {
        const rawIds = request.body.applicableTypeIds;
        if (!Array.isArray(rawIds)) {
          return response.status(400).json({ data: null, meta: {}, errors: ['applicableTypeIds debe ser una lista.'] });
        }
        await sql`DELETE FROM proyecto_tipo_informe WHERE proyecto_id = ${projectId}`;
        for (const typeId of rawIds) {
          await sql`INSERT INTO proyecto_tipo_informe (proyecto_id, tipo_informe_id) VALUES (${projectId}, ${typeId})`;
        }
        applicableTypeIds = rawIds.map(String);
      }

      return response.status(200).json({
        data: { ...updatedProjects[0], ...(applicableTypeIds !== undefined ? { applicableTypeIds } : {}) },
        meta: {},
        errors: [],
      });
    }

    if (request.method === 'POST') {
      // Igual que arriba -- crear un proyecto nuevo no pedía ningún permiso.
      if (!(await canEditModuleRequest(request, sql, 'projects'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Proyectos.'] });
      }
      const { name, bpin, company, startDate, endDate } = request.body ?? {};

      if (
        typeof name !== 'string' ||
        !name.trim() ||
        typeof bpin !== 'string' ||
        !bpin.trim() ||
        typeof company !== 'string' ||
        !company.trim()
      ) {
        return response.status(400).json({
          data: null,
          meta: {},
          errors: ['Nombre, BPIN y empresa son obligatorios.'],
        });
      }

      const existingBpin = await sql`
        SELECT proyecto_id
        FROM proyectos
        WHERE bpin = ${bpin.trim()}
        LIMIT 1
      `;

      if (existingBpin[0]) {
        return response.status(409).json({
          data: null,
          meta: {},
          errors: ['Ya existe un proyecto registrado con este BPIN.'],
        });
      }

      const existingCompanies = await sql`
        SELECT empresa_id
        FROM empresas
        WHERE nombre = ${company.trim()}
        LIMIT 1
      `;

      let companyId = existingCompanies[0]?.empresa_id;

      if (!companyId) {
        const insertedCompanies = await sql`
          INSERT INTO empresas (empresa_id, nombre)
          VALUES (
            COALESCE((SELECT MAX(empresa_id) FROM empresas), 0) + 1,
            ${company.trim()}
          )
          RETURNING empresa_id
        `;
        companyId = insertedCompanies[0]?.empresa_id;
      }

      if (!companyId) {
        throw new Error('No fue posible crear la empresa.');
      }

      const projects = await sql`
        INSERT INTO proyectos (proyecto_id, empresa_id, nombre, bpin, fecha_inicio, fecha_fin)
        VALUES (
          COALESCE((SELECT MAX(proyecto_id) FROM proyectos), 0) + 1,
          ${companyId},
          ${name.trim()},
          ${bpin.trim()},
          ${startDate || null},
          ${endDate || null}
        )
        RETURNING proyecto_id AS id, nombre AS name, bpin, activo AS active, alertas_automaticas AS "autoAlertsEnabled", empresa_id AS company_id, TO_CHAR(fecha_inicio, 'YYYY-MM-DD') AS "startDate", TO_CHAR(fecha_fin, 'YYYY-MM-DD') AS "endDate"
      `;

      const project = projects[0];

      return response.status(201).json({
        data: {
          ...project,
          company_name: company.trim(),
          applicable_type_ids: [],
          objetivoGeneral: null,
          municipios: null,
          supervisor: null,
          valorInicial: null,
        },
        meta: {},
        errors: [],
      });
    }

    // Acceso por proyecto: admin o usuario sin restricciones ve todos: los
    // demás, solo los que el admin les asignó en Usuarios. Se filtra acá
    // (no solo en el picker de tarjetas) para que la restricción aplique en
    // toda la app -- "Proyectos", selects de Informes, etc.
    const accessibleIds = await getAccessibleProjectIds(request, sql);
    const accessibleIdsArray = accessibleIds === 'all' ? [] : accessibleIds;
    const activeOnly = request.query.activeOnly === 'true' || request.query.activeOnly === '1';

    const projects = await sql`
      SELECT
        p.proyecto_id AS id,
        p.nombre AS name,
        p.bpin,
        p.activo AS active,
        p.alertas_automaticas AS "autoAlertsEnabled",
        TO_CHAR(p.fecha_inicio, 'YYYY-MM-DD') AS "startDate",
        TO_CHAR(p.fecha_fin, 'YYYY-MM-DD') AS "endDate",
        p.objetivo_general AS "objetivoGeneral",
        p.municipios,
        p.supervisor,
        p.valor_inicial AS "valorInicial",
        e.empresa_id AS company_id,
        e.nombre AS company_name,
        COALESCE(
          ARRAY_AGG(pti.tipo_informe_id) FILTER (WHERE pti.tipo_informe_id IS NOT NULL),
          ARRAY[]::bigint[]
        ) AS applicable_type_ids
      FROM proyectos p
      LEFT JOIN empresas e ON e.empresa_id = p.empresa_id
      LEFT JOIN proyecto_tipo_informe pti ON pti.proyecto_id = p.proyecto_id
      WHERE (${accessibleIds === 'all'} OR p.proyecto_id = ANY(${accessibleIdsArray}))
        AND (${!activeOnly} OR p.activo = TRUE)
      GROUP BY p.proyecto_id, e.empresa_id, e.nombre
      ORDER BY p.nombre ASC
    `;

    return response.status(200).json({
      data: projects,
      meta: { total: projects.length },
      errors: [],
    });
  } catch (error) {
    console.error('Projects query failed', error);

    if ((error as { code?: string })?.code === '23505') {
      return response.status(409).json({
        data: null,
        meta: {},
        errors: ['Ya existe un proyecto registrado con este BPIN.'],
      });
    }

    return response.status(503).json({
      data: null,
      meta: {},
      errors: ['No fue posible consultar los proyectos.'],
    });
  }
}

export default withApiMetrics('projects', handler);