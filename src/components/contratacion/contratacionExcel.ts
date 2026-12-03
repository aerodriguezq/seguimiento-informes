import {
  Contratista, CuentaCobro, DOCUMENTOS_OPCIONES, ESTADOS_CUENTA, cuentaVisible, fmtPeriodo, fullName, normalizeText, todayIso,
} from './contratacionShared';

// Columnas de "Seguimiento contratacion (VF).xlsx", en su orden. La misma
// lista sirve para leer la plantilla y para exportar, así lo exportado se
// puede volver a importar.
type Col = { header: string; key: string; group: 'datos' | 'contratacion' | 'cuenta'; type?: 'date' | 'money'; width: number };

const COLUMNS: Col[] = [
  { header: 'No.', key: 'numero', group: 'datos', width: 6 },
  { header: 'Nombres', key: 'nombres', group: 'datos', width: 20 },
  { header: 'Apellidos', key: 'apellidos', group: 'datos', width: 20 },
  { header: 'No. de cédula', key: 'cedula', group: 'datos', width: 15 },
  { header: 'Celular', key: 'celular', group: 'datos', width: 13 },
  { header: 'Celular 2', key: 'celular2', group: 'datos', width: 13 },
  { header: 'Cargo', key: 'cargo', group: 'datos', width: 32 },
  { header: 'Municipio', key: 'municipio', group: 'datos', width: 24 },
  { header: 'Honorarios mensuales', key: 'honorarios', group: 'datos', type: 'money', width: 16 },
  { header: 'Solicitud de documentos al personal (fecha)', key: 'fechaSolicitudDocumentos', group: 'contratacion', type: 'date', width: 18 },
  { header: 'Documentos completos', key: 'documentosCompletos', group: 'contratacion', width: 14 },
  { header: 'Fecha de solicitud a jurídica', key: 'fechaSolicitudJuridica', group: 'contratacion', type: 'date', width: 16 },
  { header: 'Recepción de contrato enviado por jurídica (fecha)', key: 'fechaRecepcionContrato', group: 'contratacion', type: 'date', width: 20 },
  { header: 'No. de contrato', key: 'numeroContrato', group: 'contratacion', width: 16 },
  { header: 'Fecha de inicio', key: 'fechaInicio', group: 'contratacion', type: 'date', width: 14 },
  { header: 'Observaciones contratación', key: 'observaciones', group: 'contratacion', width: 34 },
  { header: 'Estado de la cuenta', key: 'estado', group: 'cuenta', width: 26 },
  { header: 'Fecha de recepción de la cuenta', key: 'fechaRecepcion', group: 'cuenta', type: 'date', width: 16 },
  { header: 'Fecha de devolución con observaciones', key: 'fechaDevolucion', group: 'cuenta', type: 'date', width: 18 },
  { header: 'Observaciones / motivo de devolución', key: 'motivoDevolucion', group: 'cuenta', width: 34 },
  { header: 'Fecha de recepción de la cuenta corregida', key: 'fechaRecepcionCorregida', group: 'cuenta', type: 'date', width: 18 },
  { header: 'Fecha de aprobación', key: 'fechaAprobacion', group: 'cuenta', type: 'date', width: 14 },
  { header: 'Fecha de envío a pago', key: 'fechaEnvioPago', group: 'cuenta', type: 'date', width: 14 },
  { header: 'Observaciones cuenta de cobro', key: 'observaciones', group: 'cuenta', width: 40 },
];

const GROUPS = {
  datos: { title: 'DATOS DEL CONTRATISTA', color: 'FF1F4E5F' },
  contratacion: { title: 'PROCESO DE CONTRATACIÓN', color: 'FF0F766E' },
  cuenta: { title: 'CUENTAS DE COBRO', color: 'FF5B21B6' },
} as const;

export type FilaImportada = { fila: number; nombres: string; apellidos: string; honorarios: number | null; cargo: string; cuenta: Record<string, unknown> | null } & Record<string, unknown>;
export interface PlantillaLeida {
  filas: FilaImportada[];
  errores: string[]; // impiden importar
  avisos: string[]; // se importan igual, para revisar
}

export async function leerPlantilla(buffer: ArrayBuffer): Promise<PlantillaLeida> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(buffer, { type: 'array' });
  const headerIndex = new Map(COLUMNS.map((col) => [normalizeText(col.header), col]));

  for (const sheetName of workbook.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], { header: 1, raw: true, defval: null, blankrows: true });
    const headerRow = grid.findIndex((row) => {
      const cells = row.map(normalizeText);
      return cells.includes('nombres') && cells.includes('apellidos');
    });
    if (headerRow === -1) continue;

    const cols = grid[headerRow].map((cell) => headerIndex.get(normalizeText(cell)) ?? null);
    const errores: string[] = [];
    const avisos: string[] = [];
    const faltantes = COLUMNS.filter((col) => col.key !== 'numero' && !cols.includes(col)).map((col) => col.header);
    if (faltantes.length > 0) avisos.push(`Columnas que no están en el archivo y quedarán vacías: ${faltantes.join(', ')}.`);

    const filas: FilaImportada[] = [];
    // El rango de la hoja puede no arrancar en la fila 1.
    const firstRow = XLSX.utils.decode_range(workbook.Sheets[sheetName]['!ref'] ?? 'A1').s.r;

    grid.slice(headerRow + 1).forEach((row, i) => {
      const fila = firstRow + headerRow + 2 + i;
      const persona: Record<string, unknown> = {};
      const cuenta: Record<string, unknown> = {};
      row.forEach((value, c) => {
        const col = cols[c];
        if (!col || col.key === 'numero') return;
        const target = col.group === 'cuenta' ? cuenta : persona;
        const raw = typeof value === 'string' ? value.trim() : value;
        if (raw === null || raw === undefined || raw === '') return;

        if (col.type === 'date') {
          const iso = toIsoDate(raw, XLSX);
          if (iso) target[col.key] = iso;
          else errores.push(`Fila ${fila}, ${col.header}: "${raw}" no es una fecha válida.`);
        } else if (col.type === 'money') {
          const amount = toAmount(raw);
          if (amount !== null) target[col.key] = amount;
          else errores.push(`Fila ${fila}, ${col.header}: "${raw}" no es un valor válido.`);
        } else if (col.key === 'documentosCompletos' || col.key === 'estado') {
          const options: readonly string[] = col.key === 'estado' ? ESTADOS_CUENTA : DOCUMENTOS_OPCIONES;
          const match = options.find((option) => normalizeText(option) === normalizeText(raw));
          if (match) target[col.key] = match;
          else errores.push(`Fila ${fila}, ${col.header}: "${raw}" no está en la lista de opciones.`);
        } else {
          target[col.key] = String(raw);
        }
      });

      const tieneCuenta = Object.keys(cuenta).length > 0;
      if (!persona.nombres) {
        // Las filas con solo "Pendiente" prellenado cuentan como vacías.
        const conDatos = Object.keys(persona).some((key) => key !== 'documentosCompletos') || Object.keys(cuenta).some((key) => key !== 'estado');
        if (conDatos) errores.push(`Fila ${fila}: faltan los nombres.`);
        return;
      }
      filas.push({
        ...persona,
        fila,
        nombres: String(persona.nombres),
        apellidos: String(persona.apellidos ?? ''),
        cargo: String(persona.cargo ?? ''),
        honorarios: (persona.honorarios as number | undefined) ?? null,
        cuenta: tieneCuenta ? cuenta : null,
      });
    });

    if (filas.length === 0) errores.push('La hoja no tiene contratistas.');
    avisos.push(...honorariosAtipicos(filas));
    const sinCedula = filas.filter((f) => !f.cedula).length;
    if (sinCedula > 0) avisos.push(`${sinCedula} persona(s) sin número de cédula. Se reconocerán por nombre hasta que la completes.`);
    return { filas, errores, avisos };
  }

  return { filas: [], errores: ['No se encontró una hoja con las columnas "Nombres" y "Apellidos" de la plantilla.'], avisos: [] };
}

function toIsoDate(value: unknown, XLSX: typeof import('xlsx')): string | null {
  let y: number, m: number, d: number;
  if (typeof value === 'number') {
    const parsed = value > 0 ? XLSX.SSF.parse_date_code(value) : null;
    if (!parsed) return null;
    ({ y, m, d } = parsed);
  } else {
    const str = String(value);
    const iso = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    const latin = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else if (latin) [y, m, d] = [Number(latin[3]), Number(latin[2]), Number(latin[1])];
    else return null;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

// Acepta número o texto en pesos: "$ 3.000.000", "3,000,000", "3.000.000,50".
function toAmount(value: unknown): number | null {
  if (typeof value === 'number') return value >= 0 ? value : null;
  const str = String(value).replace(/[$\s]/g, '');
  if (!/^\d{1,3}([.,]\d{3})*([.,]\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(str)) return null;
  const decimals = str.match(/[.,](\d{1,2})$/);
  const integer = (decimals ? str.slice(0, -decimals[0].length) : str).replace(/[.,]/g, '');
  return Number(`${integer}.${decimals ? decimals[1] : '0'}`);
}

// Avisa cuando unos honorarios están muy lejos del valor usual de su cargo
// (típico: un cero de más o de menos). No los corrige.
function honorariosAtipicos(filas: FilaImportada[]): string[] {
  const avisos: string[] = [];
  const porCargo = new Map<string, FilaImportada[]>();
  filas.forEach((f) => {
    if (f.honorarios === null || !f.cargo) return;
    const key = normalizeText(f.cargo);
    porCargo.set(key, [...(porCargo.get(key) ?? []), f]);
  });
  porCargo.forEach((grupo) => {
    if (grupo.length < 3) return;
    const ordenados = grupo.map((f) => f.honorarios as number).sort((a, b) => a - b);
    const usual = ordenados[Math.floor(ordenados.length / 2)];
    grupo.forEach((f) => {
      const valor = f.honorarios as number;
      if (valor > usual * 4 || valor < usual / 4) {
        avisos.push(`Fila ${f.fila}, ${fullName(f)}: honorarios de $ ${valor.toLocaleString('es-CO')}; lo usual para ${f.cargo} es $ ${usual.toLocaleString('es-CO')}.`);
      }
    });
  });
  return avisos;
}

const toExcelDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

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
      const value = source?.[col.key];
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
        const value = (cuenta as any)[col.key];
        if (!value) return;
        const cell = history.getCell(rowNumber, i + 7);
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
