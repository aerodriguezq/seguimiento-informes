import { Contratista, CuentaCobro, calcularCuentas, cuentaVisible, fmtDate, fmtPeriodo, fullName, todayIso } from './contratacionShared';
import { COLUMNS as COLUMNAS_PLANTILLA, Col, DOCUMENTOS_OPCIONES, ESTADOS_CUENTA, PlantillaLeida, leerPestana, normalizeText } from '../../../server/contratacion-plantilla';

const GROUPS = {
  datos: { title: 'DATOS DEL CONTRATISTA', color: 'FF1F4E5F' },
  contratacion: { title: 'PROCESO DE CONTRATACIÓN', color: 'FF0F766E' },
  cuenta: { title: 'CUENTAS DE COBRO', color: 'FF5B21B6' },
} as const;

export async function leerArchivo(buffer: ArrayBuffer): Promise<PlantillaLeida> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(buffer, { type: 'array' });
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null, blankrows: true });
    // El rango de la hoja puede no arrancar en la fila 1.
    const plantilla = leerPestana(grid, XLSX.utils.decode_range(sheet['!ref'] ?? 'A1').s.r);
    if (plantilla) return plantilla;
  }
  return { filas: [], errores: ['No se encontró una pestaña con las columnas "Nombres" y "Apellidos" de la plantilla.'], avisos: [] };
}

const toExcelDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

// Las opcionales de la plantilla no se exportan. Las de abajo solo se exportan:
// al importar, una columna que no está en la plantilla se ignora.
const DEVOLUCIONES = 'devoluciones';
const PREVISTAS = 'cuentasPrevistas';
const REGISTRADAS = 'cuentasRegistradas';
const DEL_CONTRATO: Col[] = [
  { header: 'Fecha de fin', key: 'fechaFin', group: 'contratacion', type: 'date', width: 14 },
  { header: 'Liquidación anticipada (fecha)', key: 'fechaLiquidacion', group: 'contratacion', type: 'date', width: 16 },
  { header: 'Motivo de la liquidación anticipada', key: 'motivoLiquidacion', group: 'contratacion', width: 30 },
  { header: 'Cuentas de cobro previstas', key: PREVISTAS, group: 'contratacion', width: 13 },
  { header: 'Cuentas de cobro registradas', key: REGISTRADAS, group: 'contratacion', width: 13 },
];
const COLUMNS: Col[] = COLUMNAS_PLANTILLA.filter((col) => !col.opcional).flatMap((col) => (col.key === 'fechaInicio' ? [col, ...DEL_CONTRATO] : [col]));
COLUMNS.push({ header: 'Devoluciones', key: DEVOLUCIONES, group: 'cuenta', width: 60 });

// "2 devoluciones · No. 2 pendiente de corrección" y, debajo, cada una con sus fechas y motivo.
export function resumenDevoluciones(devoluciones: CuentaCobro['devoluciones'] | undefined): string {
  if (!devoluciones?.length) return 'Sin devoluciones';
  const ultima = devoluciones[devoluciones.length - 1];
  const estado = ultima.fechaRecepcionCorregida
    ? (devoluciones.length === 1 ? 'Recibida corregida' : 'Todas recibidas corregidas')
    : `No. ${ultima.numero} pendiente de corrección`;
  const lineas = devoluciones.map((d) => [
    `No. ${d.numero}`,
    `devuelta ${d.fechaDevolucion ? fmtDate(d.fechaDevolucion) : 'sin fecha'}`,
    d.fechaRecepcionCorregida ? `corregida ${fmtDate(d.fechaRecepcionCorregida)}` : 'pendiente',
    d.motivo ? `Motivo: ${d.motivo}` : '',
  ].filter(Boolean).join(' · '));
  return [`${devoluciones.length} ${devoluciones.length === 1 ? 'devolución' : 'devoluciones'} · ${estado}`, ...lineas].join('\n');
}

const valorDe = (fuente: Record<string, any> | null, key: string) => {
  if (!fuente) return null;
  if (key === DEVOLUCIONES) return resumenDevoluciones(fuente.devoluciones);
  if (key === PREVISTAS) return calcularCuentas(fuente.fechaInicio, fuente.fechaFin, fuente.fechaLiquidacion)?.total ?? null;
  if (key === REGISTRADAS) return fuente.cuentas?.length ?? 0;
  return fuente[key];
};

export async function exportarExcel(contratistas: Contratista[], periodo: string, projectName: string): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();

  const sheet = workbook.addWorksheet('Seguimiento', { views: [{ state: 'frozen', xSplit: 3, ySplit: 2 }] });
  const styleHeader = (cell: import('exceljs').Cell, color: string) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  };
  (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).forEach((group) => {
    const first = COLUMNS.findIndex((col) => col.group === group) + 1;
    const last = first + COLUMNS.filter((col) => col.group === group).length - 1;
    sheet.mergeCells(1, first, 1, last);
    const cell = sheet.getCell(1, first);
    cell.value = group === 'cuenta' && periodo ? `${GROUPS.cuenta.title} (${fmtPeriodo(periodo).toUpperCase()})` : GROUPS[group].title;
    styleHeader(cell, GROUPS[group].color);
  });
  COLUMNS.forEach((col, i) => {
    sheet.getColumn(i + 1).width = col.width;
    const cell = sheet.getCell(2, i + 1);
    cell.value = col.header;
    styleHeader(cell, GROUPS[col.group].color);
  });
  sheet.getRow(2).height = 44;

  contratistas.forEach((c, r) => {
    const cuenta = cuentaVisible(c, periodo);
    COLUMNS.forEach((col, i) => {
      const source = (col.group === 'cuenta' ? cuenta : c) as Record<string, any> | null;
      const value = valorDe(source, col.key);
      const cell = sheet.getCell(r + 3, i + 1);
      cell.alignment = { vertical: 'top', wrapText: true };
      if (col.key === 'documentosCompletos') cell.dataValidation = { type: 'list', allowBlank: true, formulae: ['Listas!$A$2:$A$4'] };
      if (col.key === 'estado') cell.dataValidation = { type: 'list', allowBlank: true, formulae: ['Listas!$B$2:$B$9'] };
      if (value === null || value === undefined || value === '') return;
      if (col.type === 'date') {
        cell.value = toExcelDate(value);
        cell.numFmt = 'dd/mm/yyyy';
      } else {
        cell.value = value;
        if (col.type === 'money') cell.numFmt = '"$"#,##0';
      }
    });
  });
  sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: COLUMNS.length } };

  // Historial completo: todas las cuentas de cada persona, mes a mes.
  const cuentaCols = COLUMNS.filter((col) => col.group === 'cuenta');
  const history = workbook.addWorksheet('Historial de cuentas', { views: [{ state: 'frozen', ySplit: 1 }] });
  const historyHeaders = ['Contratista', 'No. de cédula', 'Cargo', 'Municipio', 'Cuenta No.', 'Mes', ...cuentaCols.map((col) => col.header)];
  historyHeaders.forEach((header, i) => {
    const cell = history.getCell(1, i + 1);
    cell.value = header;
    styleHeader(cell, GROUPS.cuenta.color);
    history.getColumn(i + 1).width = i < 6 ? [32, 15, 32, 24, 10, 18][i] : cuentaCols[i - 6].width;
  });
  let rowNumber = 2;
  contratistas.forEach((c) => {
    [...c.cuentas].reverse().forEach((cuenta: CuentaCobro) => {
      [fullName(c), c.cedula, c.cargo, c.municipio, cuenta.numero, fmtPeriodo(cuenta.periodo)].forEach((value, i) => {
        history.getCell(rowNumber, i + 1).value = value;
      });
      cuentaCols.forEach((col, i) => {
        const value = valorDe(cuenta as Record<string, any>, col.key);
        if (!value) return;
        const cell = history.getCell(rowNumber, i + 7);
        cell.alignment = { vertical: 'top', wrapText: true };
        cell.value = col.type === 'date' ? toExcelDate(value) : value;
        if (col.type === 'date') cell.numFmt = 'dd/mm/yyyy';
      });
      rowNumber += 1;
    });
  });

  const lists = workbook.addWorksheet('Listas', { state: 'hidden' });
  lists.getColumn(1).values = ['Sí / No / Pendiente', ...DOCUMENTOS_OPCIONES];
  lists.getColumn(2).values = ['Estado cuenta de cobro', ...ESTADOS_CUENTA];

  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `contratacion_${normalizeText(projectName).replace(/[^a-z0-9]+/g, '_')}_${todayIso()}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
