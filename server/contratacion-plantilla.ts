// Lectura de la plantilla "Seguimiento contratacion (VF)". Módulo puro, sin
// dependencias: lo usan el backend (Google Sheets) y el navegador (archivo
// Excel), para que las dos fuentes se lean con exactamente las mismas reglas.

export const DOCUMENTOS_OPCIONES = ['Sí', 'No', 'Pendiente'] as const;

// Checklist de cada contratista. Se marca en su ficha; no viene en la plantilla.
export const CHECKLIST_CONTRATISTA = [
  { key: 'arl', label: 'Afiliación a la ARL' },
  { key: 'contratoFisico', label: 'Contrato firmado en físico' },
  { key: 'contratoDigital', label: 'Copia digital del contrato' },
] as const;
export type ChecklistKey = (typeof CHECKLIST_CONTRATISTA)[number]['key'];

// Documentos del expediente de contratación de cada persona. Es la lista
// que se puede marcar al registrar una observación (ver contratista_observaciones),
// cada uno con su propia nota -- no se marca aquí si ya se entregó o no, eso
// lo dice la observación.
export const DOCUMENTOS_CONTRATACION = [
  { key: 'cedula', label: 'Fotocopia de la cédula' },
  { key: 'hojaVida', label: 'Hoja de vida' },
  { key: 'soportesAcademicos', label: 'Soportes académicos' },
  { key: 'tarjetaProfesional', label: 'Tarjeta profesional' },
  { key: 'soportesLaborales', label: 'Soportes laborales' },
  { key: 'rut', label: 'RUT actualizado' },
  { key: 'certProcuraduria', label: 'Certificado de Procuraduría' },
  { key: 'certContraloria', label: 'Certificado de Contraloría' },
  { key: 'certAntecedentesPolicia', label: 'Certificado de antecedentes judiciales (Policía)' },
  { key: 'certMedidasCorrectivas', label: 'Certificado de medidas correctivas' },
  { key: 'certRedam', label: 'Certificado REDAM' },
  { key: 'certBancaria', label: 'Certificación bancaria' },
  { key: 'certPension', label: 'Certificado de afiliación a pensión' },
  { key: 'certSalud', label: 'Certificado de afiliación a salud' },
  { key: 'certArl', label: 'Certificado de afiliación a ARL' },
  { key: 'libretaMilitar', label: 'Libreta militar' },
  { key: 'examenMedico', label: 'Examen médico preocupacional (6 meses)' },
  { key: 'acuerdoConfidencialidad', label: 'Acuerdo de confidencialidad' },
  { key: 'autorizacionDatos', label: 'Formato de autorización de datos' },
  { key: 'formatoAnticorrupcion', label: 'Formato anticorrupción y declaración de inhabilidades e incompatibilidades' },
  { key: 'declaracionJuramentada', label: 'Declaración juramentada' },
] as const;
export type DocumentoContratacionKey = (typeof DOCUMENTOS_CONTRATACION)[number]['key'];

// Cuántas cuentas de cobro debe tener una persona: una por mes calendario,
// desde el mes de inicio hasta el de fin. Si el contrato se liquida antes, se
// cuenta hasta el mes de la liquidación. El primer y el último mes pueden ser
// parciales (se informan sus días). Fechas en formato YYYY-MM-DD.
export interface CalculoCuentas {
  total: number; // las que debe tener
  porContrato: number | null; // las que serían hasta la fecha de fin (null si no hay fecha de fin)
  desde: string; // YYYY-MM
  hasta: string; // YYYY-MM
  liquidada: boolean;
  diasPrimerMes: number | null; // null = mes completo
  diasUltimoMes: number | null;
}

const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const partes = (iso: string) => iso.split('-').map(Number) as [number, number, number];
const mesesEntre = (a: string, b: string) => {
  const [ya, ma] = partes(a);
  const [yb, mb] = partes(b);
  return (yb * 12 + mb) - (ya * 12 + ma) + 1;
};

export function calcularCuentas(inicio: string | null | undefined, fin: string | null | undefined, liquidacion?: string | null): CalculoCuentas | null {
  if (!inicio) return null;
  const finValido = fin && fin >= inicio ? fin : null;
  const liquidada = Boolean(liquidacion && liquidacion >= inicio && (!finValido || liquidacion < finValido));
  const hasta = liquidada ? liquidacion! : finValido;
  if (!hasta) return null;
  const [yi, mi, di] = partes(inicio);
  const [yh, mh, dh] = partes(hasta);
  const total = mesesEntre(inicio, hasta);
  let diasPrimerMes: number | null = di > 1 ? ultimoDia(yi, mi) - di + 1 : null;
  let diasUltimoMes: number | null = dh < ultimoDia(yh, mh) ? dh : null;
  if (total === 1) {
    const dias = dh - di + 1;
    diasPrimerMes = dias < ultimoDia(yi, mi) ? dias : null;
    diasUltimoMes = null;
  }
  return {
    total,
    porContrato: finValido ? mesesEntre(inicio, finValido) : null,
    desde: inicio.slice(0, 7),
    hasta: hasta.slice(0, 7),
    liquidada,
    diasPrimerMes,
    diasUltimoMes,
  };
}

export const ESTADOS_CUENTA = [
  'Pendiente por radicar',
  'Recibida',
  'En revisión',
  'Devuelta con observaciones',
  'Corregida / recibida de nuevo',
  'Aprobada',
  'Enviada a pago',
  'Pagada',
] as const;

export function normalizeText(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Columnas de la plantilla, en su orden. La misma lista sirve para leerla y
// para exportar, así lo exportado se puede volver a importar.
// opcional: se lee si viene en el archivo, pero no se exporta ni se avisa si falta.
export type Col = { header: string; key: string; group: 'datos' | 'contratacion' | 'cuenta'; type?: 'date' | 'money'; width: number; opcional?: boolean };

export const COLUMNS: Col[] = [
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
  { header: 'Fecha de aprobación (área de ejecución)', key: 'fechaAprobacionEjecucion', group: 'cuenta', type: 'date', width: 16 },
  { header: 'Fecha de aprobación (área jurídica)', key: 'fechaAprobacionJuridica', group: 'cuenta', type: 'date', width: 16 },
  { header: 'Fecha de envío a pago', key: 'fechaEnvioPago', group: 'cuenta', type: 'date', width: 14 },
  { header: 'Observaciones cuenta de cobro', key: 'observaciones', group: 'cuenta', width: 40, opcional: true },
];

export type FilaImportada = { fila: number; nombres: string; apellidos: string; honorarios: number | null; cargo: string; cuenta: Record<string, unknown> | null } & Record<string, unknown>;
export interface PlantillaLeida {
  filas: FilaImportada[];
  errores: string[]; // impiden importar
  avisos: string[]; // se importan igual, para revisar
}

// Devuelve null si la pestaña no es la de la plantilla. `firstRow` es la fila
// (desde 0) en la que arranca `grid` dentro de la hoja.
export function leerPestana(grid: unknown[][], firstRow = 0): PlantillaLeida | null {
  const headerIndex = new Map(COLUMNS.map((col) => [normalizeText(col.header), col]));
  const headerRow = grid.findIndex((row) => {
    const cells = row.map(normalizeText);
    return cells.includes('nombres') && cells.includes('apellidos');
  });
  if (headerRow === -1) return null;

  const cols = grid[headerRow].map((cell) => headerIndex.get(normalizeText(cell)) ?? null);
  const errores: string[] = [];
  const avisos: string[] = [];
  const faltantes = COLUMNS.filter((col) => col.key !== 'numero' && !col.opcional && !cols.includes(col)).map((col) => col.header);
  if (faltantes.length > 0) avisos.push(`Columnas que no están en el archivo y quedarán vacías: ${faltantes.join(', ')}.`);

  const filas: FilaImportada[] = [];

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
      if (typeof raw === 'string' && /^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NUM!|NULL!|ERROR!)$/.test(raw)) {
        errores.push(`Fila ${fila}, ${col.header}: la fórmula da error (${raw}).`);
        return;
      }

      if (col.type === 'date') {
        const iso = toIsoDate(raw);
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

// Excel y Google Sheets entregan las fechas como número de serie.
const SERIAL_EPOCH = Date.UTC(1899, 11, 30);

function toIsoDate(value: unknown): string | null {
  if (typeof value === 'number') {
    if (value < 1 || value > 100000) return null;
    return new Date(SERIAL_EPOCH + Math.floor(value) * 86400000).toISOString().slice(0, 10);
  }
  const str = String(value);
  const iso = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const latin = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  let y: number, m: number, d: number;
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (latin) [y, m, d] = [Number(latin[3]), Number(latin[2]), Number(latin[1])];
  else return null;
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
        avisos.push(`Fila ${f.fila}, ${`${f.nombres} ${f.apellidos}`.trim()}: honorarios de $ ${valor.toLocaleString('es-CO')}; lo usual para ${f.cargo} es $ ${usual.toLocaleString('es-CO')}.`);
      }
    });
  });
  return avisos;
}

// Campos obligatorios de una cuenta de cobro según su estado. Lo exige el
// backend al crear o editar una cuenta en la app; lo importado se guarda como
// viene y la pantalla muestra qué le falta.
export type CampoCuenta = 'fechaRecepcion' | 'fechaDevolucion' | 'motivoDevolucion' | 'fechaRecepcionCorregida' | 'fechaAprobacionEjecucion' | 'fechaAprobacionJuridica' | 'fechaEnvioPago';

export const CAMPO_CUENTA_LABEL: Record<CampoCuenta, string> = {
  fechaRecepcion: 'Fecha de recepción',
  fechaDevolucion: 'Fecha de devolución',
  motivoDevolucion: 'Motivo de devolución',
  fechaRecepcionCorregida: 'Fecha de recepción corregida',
  fechaAprobacionEjecucion: 'Fecha de aprobación del área de ejecución',
  fechaAprobacionJuridica: 'Fecha de aprobación del área jurídica',
  fechaEnvioPago: 'Fecha de envío a pago',
};

const DEVOLUCION: CampoCuenta[] = ['fechaDevolucion', 'motivoDevolucion', 'fechaRecepcionCorregida'];
const APROBACION: CampoCuenta[] = ['fechaAprobacionEjecucion', 'fechaAprobacionJuridica'];

export function camposRequeridos(cuenta: { estado: string } & Partial<Record<CampoCuenta, string | null>>): CampoCuenta[] {
  // Si la cuenta tuvo devolución, para seguir adelante debe quedar completa.
  const conDevolucion = DEVOLUCION.some((campo) => cuenta[campo]) ? DEVOLUCION : [];
  switch (cuenta.estado) {
    case 'Recibida': return ['fechaRecepcion'];
    case 'En revisión': return ['fechaRecepcion', ...conDevolucion];
    case 'Devuelta con observaciones': return ['fechaRecepcion', 'fechaDevolucion', 'motivoDevolucion'];
    case 'Corregida / recibida de nuevo': return ['fechaRecepcion', ...DEVOLUCION];
    // Ejecución y jurídica suelen aprobar en fechas distintas: para guardar
    // "Aprobada" basta con llegar a este estado, sin esperar a que ambas
    // áreas ya hayan aprobado (eso solo se exige para seguir a "Enviada a
    // pago"). Mientras falte alguna, la línea de tiempo lo señala en ámbar
    // sin bloquear el guardado (ver situacionDe en CuentaTimeline.tsx).
    case 'Aprobada': return ['fechaRecepcion', ...conDevolucion];
    case 'Enviada a pago':
    case 'Pagada': return ['fechaRecepcion', ...conDevolucion, ...APROBACION, 'fechaEnvioPago'];
    default: return [];
  }
}

export function camposFaltantes(cuenta: { estado: string } & Partial<Record<CampoCuenta, string | null>>): CampoCuenta[] {
  return camposRequeridos(cuenta).filter((campo) => !String(cuenta[campo] ?? '').trim());
}
