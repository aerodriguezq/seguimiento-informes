// Tipos de documento de una cuenta de cobro y cómo reconocerlos en el texto
// que devuelve el OCR. Módulo puro, sin dependencias: lo usan el backend (al
// leer cada archivo de Drive) y el navegador (para listar y corregir tipos).

import { normalizeText } from './contratacion-plantilla.js';
import { codigoEpsDePlanilla, epsConocida, epsEnTexto, epsSoiDePlanilla } from './contratacion-eps.js';

export const SIN_IDENTIFICAR = 'Sin identificar';

interface Regla {
  tipo: string;
  requerido: boolean; // sin él, la cuenta está incompleta
  fuertes: RegExp[]; // frases que casi solo aparecen en ese documento (valen 3)
  debiles: RegExp[]; // palabras que suelen acompañarlo (valen 1)
  archivo: RegExp; // en el nombre del archivo (vale 2)
}

// Las expresiones van sobre texto normalizado: minúsculas, sin tildes y con
// los espacios colapsados (normalizeText).
//
// Revisadas el 2026-12-17 contra los 78 documentos ya leídos de 9 cuentas
// reales (ver scripts de prueba): cada carpeta trae los mismos 9 documentos
// (cuenta, informe, formato de ingresos e IVA, formato del Decreto 2231,
// planilla, RUT, certificación bancaria, verificación y registro
// fotográfico). "Cédula de ciudadanía" aparece en casi todos, así que no
// sirve para reconocer el documento de identidad.
const BANCOS = /bancolombia|davivienda|bbva|banco de bogota|banco agrario|banco popular|banco caja social|av villas|banco de occidente|scotiabank|colpatria|itau|nequi|daviplata|banco w\b|bancamia|banco falabella/;

const REGLAS: Regla[] = [
  {
    tipo: 'Cuenta de cobro',
    requerido: true,
    fuertes: [/cuenta de cobro (n|no|numero|#|\d)/, /documento equivalente/],
    debiles: [/cuenta de cobro/, /\bdebe a\b/, /la suma de/, /por concepto de/, /valor a cobrar/, /no responsable de iva/],
    archivo: /cuenta|cobro/,
  },
  {
    tipo: 'Informe de actividades',
    requerido: true,
    fuertes: [/informe (mensual )?de actividades/, /informe (mensual )?de (ejecucion|gestion)/, /actividades (desarrolladas|realizadas|ejecutadas)/],
    debiles: [/obligaciones (contractuales|especificas|generales)/, /evidencias?/, /periodo (del informe|reportado)/, /avance/],
    archivo: /informe|actividades/,
  },
  {
    tipo: 'Planilla de seguridad social',
    requerido: true,
    fuertes: [
      /planilla (integrada|unica|de (liquidacion de )?aportes)/, /\bpila\b/, /ingreso base de cotizacion/, /aportes? (a|al sistema de) seguridad social/,
      /planilla resumen/, /resumen general de pago/, /soporte de pago/, /comprobante (de )?liquidacion/, /autoliquidacion aportes/,
      /referencia de pago \(pin\)/, /liquidacion detallada de aportes/,
    ],
    debiles: [/\bibc\b/, /\beps\b/, /pension/, /riesgos (laborales|profesionales)|\barl\b/, /caja de compensacion/, /aportes/, /cotizante/, /mi planilla|aportes en linea|soi\b|simple\b/],
    archivo: /planilla|pila|seguridad|aportes/,
  },
  {
    tipo: 'Certificado de aportes',
    requerido: false,
    fuertes: [/certificado de pago para el cotizante/, /certificado de aportes/, /certificamos que .{0,120}realizo el pago de aportes/, /certificacion de pago de aportes/],
    debiles: [/aportes realizados a seguridad social/, /periodo cotizacion/],
    archivo: /certificado.?(soi|aportes|de pago)/,
  },
  {
    tipo: 'Certificado de cumplimiento',
    requerido: false,
    fuertes: [/certifica(do|cion)? de cumplimiento/, /recibido a satisfaccion/, /el suscrito supervisor/, /certificacion de supervision/],
    debiles: [/cumplio (a cabalidad|con las obligaciones)/, /interventor/],
    archivo: /cumplimiento|satisfaccion/,
  },
  {
    tipo: 'Formato de ingresos e IVA',
    requerido: false,
    fuertes: [/responsabilidad frente al impuesto sobre las? ventas?/, /articulo 388 del estatuto tributario/, /responsabilidad ante el iva/, /ingresos y responsabilidad/],
    debiles: [/\biva\b/, /ingresos brutos/, /prestacion de mis servicios/],
    archivo: /ingresos|\biva\b/,
  },
  {
    tipo: 'Formato Decreto 2231',
    requerido: false,
    fuertes: [/decreto 2231/],
    debiles: [/impuesto sobre la renta/, /ley 2277/, /decreto 1625 de 2016/],
    archivo: /2231|decreto/,
  },
  {
    tipo: 'RUT',
    requerido: false,
    fuertes: [/registro unico tributario/, /formulario del registro unico tributario/, /numero de identificacion tributaria \(nit\)/],
    debiles: [/\bdian\b/, /\b001\b/, /responsabilidades,? calidades y atributos/, /actividad economica/, /direccion seccional/],
    archivo: /\brut\b/,
  },
  {
    tipo: 'Certificación bancaria',
    requerido: false,
    fuertes: [/certificacion bancaria/, /referencia bancaria/, /(cuenta|cuentas) (de )?ahorros?/, /cuenta corriente/, /se permite informar que/, /tiene con el banco/],
    debiles: [BANCOS, /\bbanco\b/, /titular/, /se encuentra (activa|vigente)/, /vinculad[oa]/, /fecha de apertura/],
    archivo: /banc/,
  },
  {
    tipo: 'Verificación de documentos',
    requerido: false,
    fuertes: [/verificacion (de )?documentos/, /verificado \(marcar/],
    debiles: [/documento verificacion/, /observaciones/],
    archivo: /verificaci/,
  },
  {
    tipo: 'Registro fotográfico',
    requerido: false,
    fuertes: [/registro fotografico/],
    debiles: [/fotografias?/, /evidencias?/],
    archivo: /fotograf/,
  },
  {
    tipo: 'Factura electrónica',
    requerido: false,
    fuertes: [/factura electronica de venta/, /\bcufe\b/],
    debiles: [/factura/, /resolucion de facturacion/],
    archivo: /factura/,
  },
  {
    tipo: 'Documento de identidad',
    requerido: false,
    fuertes: [/identificacion personal/, /registraduria nacional/],
    debiles: [/republica de colombia/, /fecha de nacimiento/, /lugar de nacimiento/, /estatura/, /\bg\.?s\.?\s*rh\b/],
    archivo: /cedula|\bc\.?c\b|identidad/,
  },
  {
    tipo: 'Contrato',
    requerido: false,
    fuertes: [/el contratista se obliga/, /clausula (primera|segunda)/],
    debiles: [/contrato de prestacion de servicios/, /clausula/, /objeto del contrato/],
    archivo: /contrato/,
  },
];

export const TIPOS_DOCUMENTO = [...REGLAS.map((regla) => regla.tipo), 'Otro'] as const;
export const DOCUMENTOS_REQUERIDOS = REGLAS.filter((regla) => regla.requerido).map((regla) => regla.tipo);

const contar = (texto: string, re: RegExp) => (texto.match(new RegExp(re.source, 'g')) ?? []).length;

// El tipo que más puntos suma, si llega al mínimo. El inicio del documento
// pesa doble: ahí suele estar el título.
export function clasificarDocumento(textoOcr: string, nombreArchivo: string): string {
  const texto = normalizeText(textoOcr);
  const inicio = texto.slice(0, 400);
  const nombre = normalizeText(nombreArchivo).replace(/[_.-]+/g, ' ');
  let mejor = { tipo: SIN_IDENTIFICAR, puntos: 0 };
  for (const regla of REGLAS) {
    let puntos = 0;
    for (const re of regla.fuertes) puntos += 3 * Math.min(contar(texto, re), 3) + (re.test(inicio) ? 3 : 0);
    for (const re of regla.debiles) puntos += Math.min(contar(texto, re), 3);
    if (regla.archivo.test(nombre)) puntos += 2;
    if (puntos > mejor.puntos) mejor = { tipo: regla.tipo, puntos };
  }
  return mejor.puntos >= 3 ? mejor.tipo : SIN_IDENTIFICAR;
}

// ¿Aparece la cédula de la persona en el documento? Se comparan solo los
// dígitos: el OCR trae "1.047.000", "1 047 000" o "1047000".
export function contieneCedula(textoOcr: string, cedula: string): boolean | null {
  const buscada = cedula.replace(/\D/g, '');
  if (buscada.length < 5) return null;
  return textoOcr.replace(/(\d)[.,\s](?=\d)/g, '$1').includes(buscada);
}

// Con qué operador de PILA se pagó la planilla -- para que "Certificado de
// aportes" (CertificadoAportes.tsx) ofrezca directo el botón del portal
// correcto, sin que la persona tenga que adivinar cuál es.
//
// Primero por el nombre del operador; si no aparece, por el formato del PDF.
// Los PDF de Aportes en Línea y de Asopagos llevan el nombre solo en el
// logo (una imagen que el OCR no lee), así que se reconocen por sus títulos
// y campos, confirmados viendo los PDF reales de las cuentas el 2026-12-17:
// - Aportes en Línea: "Planilla Resumen", "Resumen General de Pago" o
//   "Comprobante Liquidación" (este último es la liquidación SIN pagar).
// - Asopagos: "Referencia de pago (PIN)", "Cod. dependencia o sucursal",
//   "Fecha de pago del siguiente mes".
// - ACH SOI: "Planilla integrada autoliquidación aportes", "Soporte de pago
//   general/para el cotizante" y su certificado "Certificado de pago para el
//   cotizante"; el pie trae "Usuario: SOI".
export const OPERADORES_PLANILLA = ['soi', 'aportesenlinea', 'asopagos'] as const;
export type OperadorPlanilla = (typeof OPERADORES_PLANILLA)[number];

const NOMBRES_OPERADOR: Record<OperadorPlanilla, RegExp[]> = {
  soi: [/ach colombia/, /achcolombia/, /nuevosoi/, /\bsoi\b/],
  aportesenlinea: [/aportes en linea/, /aportesenlinea/],
  asopagos: [/asopagos/, /enlace-?apb/, /\binterssi\b/],
};

const FORMATOS_OPERADOR: Record<OperadorPlanilla, RegExp[]> = {
  soi: [/planilla integrada autoliquidacion aportes/, /soporte de pago (general|para el cotizante)/, /certificado de pago para el cotizante/],
  aportesenlinea: [/planilla resumen/, /resumen general de pago/, /comprobante (de )?liquidacion/],
  asopagos: [/referencia de pago \(pin\)/, /cod\.? dependencia o sucursal/, /fecha de pago del siguiente mes/],
};

const unico = (texto: string, patrones: Record<OperadorPlanilla, RegExp[]>): OperadorPlanilla | null => {
  const encontrados = OPERADORES_PLANILLA.filter((op) => patrones[op].some((re) => re.test(texto)));
  return encontrados.length === 1 ? encontrados[0] : null;
};

// null si no se reconoce ninguno, o si el texto menciona más de uno (más
// vale no adivinar que ofrecer el botón equivocado).
export function identificarOperadorPlanilla(textoOcr: string): OperadorPlanilla | null {
  const texto = normalizeText(textoOcr);
  return unico(texto, NOMBRES_OPERADOR) ?? unico(texto, FORMATOS_OPERADOR);
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MES_RE = `(${MESES.join('|')}|setiembre)`;
const numMes = (nombre: string) => (nombre === 'setiembre' ? 9 : MESES.indexOf(nombre) + 1);
const periodo = (anio: number | string, mes: number | string) => `${anio}-${String(mes).padStart(2, '0')}`;

// Períodos de cotización (AAAA-MM) que trae la planilla. Las fechas completas
// (de pago, límite) no cuentan. Cada operador lo escribe distinto:
// "2026-11" (Aportes en Línea, Asopagos), "noviembre / 2026" o "MES:
// noviembre ... AÑO: 2026" (ACH SOI). Si el OCR desordenó el texto (pasa
// con las tablas de SOI), se usa el único mes escrito en letras y el año de
// la fecha de pago.
export function periodosDePlanilla(textoOcr: string): string[] {
  const texto = normalizeText(textoOcr);
  const encontrados = new Set<string>();
  for (const m of texto.matchAll(/\b(20\d\d)[-/](0[1-9]|1[0-2])\b(?![-/]\d)/g)) encontrados.add(periodo(m[1], m[2]));
  for (const m of texto.matchAll(new RegExp(`\\b${MES_RE}\\s*/\\s*(20\\d\\d)\\b`, 'g'))) encontrados.add(periodo(m[2], numMes(m[1])));
  for (const m of texto.matchAll(new RegExp(`\\bmes:? ${MES_RE}\\b.{0,120}?\\bano:? (20\\d\\d)\\b`, 'g'))) encontrados.add(periodo(m[2], numMes(m[1])));
  if (encontrados.size === 0) {
    const meses = [...new Set([...texto.matchAll(new RegExp(`\\b${MES_RE}\\b`, 'g'))].map((m) => numMes(m[1])))];
    const fecha = texto.match(/\b(20\d\d)[-/](0[1-9]|1[0-2])[-/](0[1-9]|[12]\d|3[01])\b/);
    if (meses.length === 1 && fecha) {
      const anio = Number(fecha[1]) - (meses[0] > Number(fecha[2]) ? 1 : 0);
      encontrados.add(periodo(anio, meses[0]));
    }
  }
  return [...encontrados].sort();
}

export type ClasePlanilla = 'pago' | 'liquidacion' | 'certificado';

// Si es el soporte de una planilla pagada, la liquidación todavía sin pagar
// ("Comprobante Liquidación ... Pague hasta", de Aportes en Línea) o el
// certificado de aportes. null si no se sabe.
export function claseDePlanilla(textoOcr: string): ClasePlanilla | null {
  const texto = normalizeText(textoOcr);
  if (/certificado de pago para el cotizante|certificamos que .{0,120}realizo el pago de aportes|certificado de aportes/.test(texto)) return 'certificado';
  const pagada = /total pagado|soporte de pago|comprobante de pago|planilla resumen|resumen general de pago|numero (de )?autorizacion|planilla pagada|\bpagado\b/.test(texto);
  if (!pagada && /comprobante (de )?liquidacion|pague hasta/.test(texto)) return 'liquidacion';
  return pagada || /fecha (de )?pago:? 20\d\d/.test(texto) ? 'pago' : null;
}

const nombreMes = (p: string) => `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const mesAnterior = (p: string) => {
  const [anio, mes] = p.split('-').map(Number);
  return mes === 1 ? periodo(anio - 1, 12) : periodo(anio, mes - 1);
};

export interface RevisionPlanilla {
  operador: OperadorPlanilla | null;
  clase: ClasePlanilla | null;
  periodo: string | null; // AAAA-MM: el de salud (el último que trae)
  eps: string | null; // la EPS a la que se pagó, si es una sola
  cedula: string | null; // la del cotizante, si aparece una sola
  epsSoi: string | null; // la opción exacta de ACH SOI, por el código de la administradora de salud
  epsCodigo: string | null; // el código de la administradora de salud ("ESSC07"), si es uno solo
  alertas: string[];
}

// La cédula del cotizante en la planilla o el certificado, para quien no la
// tiene en la ficha. Formatos vistos en los PDF reales: "CC 1102872164"
// (Aportes en Línea), "IDENTIFICACIÓN: CC-1192729491" (Asopagos), "CÉDULA DE
// CIUDADANÍA 1002258740" (ACH SOI), "IDENTIFICA CIÓN 1108760488 CC". Solo si aparece una sola: si hay varias
// (planilla de una empresa), no se adivina.
const PATRONES_CEDULA = [
  /\bC\.?\s?C\b\.?\s*(?:N[°º.o]*|No\.?)?\s*[-:]?\s*(\d{6,10})\b/gi,
  /\bc[eé]dula\s+de\s+ciudadan[ií]a\s*[,:]?\s*(\d{6,10})\b/gi,
  /\bidentifica\s?ci[oó]n\s*:?\s*(\d{6,10})\s+C\.?C\b/gi, // "IDENTIFICA CIÓN 1108760488 CC" (Asopagos, otro formato)
];
export function cedulaDePlanilla(textoOcr: string): string | null {
  const texto = textoOcr.replace(/(\d)[.,](?=\d{3}(?!\d))/g, '$1');
  const encontradas = new Set<string>();
  for (const patron of PATRONES_CEDULA) {
    for (const coincidencia of texto.matchAll(patron)) encontradas.add(coincidencia[1]);
  }
  return encontradas.size === 1 ? [...encontradas][0] : null;
}

// Lo que hay que revisar a mano de una planilla (o certificado) frente a la
// cuenta: que sea el soporte de pago y no la liquidación, que el período
// corresponda (el del mes de la cuenta o el anterior: los independientes
// pagan mes vencido) y que la EPS sea la registrada.
export function revisarPlanilla(textoOcr: string, cuenta: { periodo: string | null; epsPersona: string | null }): RevisionPlanilla {
  const periodos = periodosDePlanilla(textoOcr);
  const clase = claseDePlanilla(textoOcr);
  const epsPagadas = epsEnTexto(textoOcr).map((eps) => eps.nombre);
  const epsPersona = cuenta.epsPersona ? epsConocida(cuenta.epsPersona)?.nombre ?? cuenta.epsPersona.trim() : null;
  const alertas: string[] = [];
  if (clase === 'liquidacion') alertas.push('Es la liquidación de la planilla (sin pagar), no el soporte de pago.');
  const periodoCuenta = cuenta.periodo?.slice(0, 7) ?? null;
  const salud = periodos.at(-1) ?? null;
  if (periodoCuenta && periodos.length && !periodos.some((p) => p === periodoCuenta || p === mesAnterior(periodoCuenta))) {
    alertas.push(`Es del período ${periodos.map(nombreMes).join(' / ')}; la cuenta es de ${nombreMes(periodoCuenta)}.`);
  }
  if (epsPersona && epsPagadas.length && !epsPagadas.includes(epsPersona)) {
    alertas.push(`La EPS de la planilla (${epsPagadas.join(', ')}) no es la registrada (${epsPersona}).`);
  }
  return {
    operador: identificarOperadorPlanilla(textoOcr),
    clase,
    periodo: salud,
    eps: epsPagadas.length === 1 ? epsPagadas[0] : null,
    cedula: cedulaDePlanilla(textoOcr),
    epsSoi: epsSoiDePlanilla(textoOcr),
    epsCodigo: codigoEpsDePlanilla(textoOcr),
    alertas,
  };
}
