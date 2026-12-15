// Tipos de documento de una cuenta de cobro y cómo reconocerlos en el texto
// que devuelve el OCR. Módulo puro, sin dependencias: lo usan el backend (al
// leer cada archivo de Drive) y el navegador (para listar y corregir tipos).

import { normalizeText } from './contratacion-plantilla.js';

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
const REGLAS: Regla[] = [
  {
    tipo: 'Cuenta de cobro',
    requerido: true,
    fuertes: [/cuenta de cobro/, /documento equivalente/],
    debiles: [/\bdebe a\b/, /la suma de/, /por concepto de/, /valor a cobrar/, /no responsable de iva/],
    archivo: /cuenta|cobro|\bcc\b/,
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
    fuertes: [/planilla (integrada|unica|de (liquidacion de )?aportes)/, /\bpila\b/, /ingreso base de cotizacion/, /aportes? (a|al sistema de) seguridad social/],
    debiles: [/\bibc\b/, /\beps\b/, /pension/, /riesgos laborales|\barl\b/, /caja de compensacion/, /aportes/, /cotizante/, /mi planilla|aportes en linea|soi\b|simple\b/],
    archivo: /planilla|pila|seguridad|aportes/,
  },
  {
    tipo: 'Certificado de cumplimiento',
    requerido: false,
    fuertes: [/certifica(do|cion)? de cumplimiento/, /recibido a satisfaccion/, /el suscrito supervisor/, /certificacion de supervision/],
    debiles: [/supervisor/, /cumplio (a cabalidad|con las obligaciones)/, /interventor/],
    archivo: /cumplimiento|supervis|satisfaccion/,
  },
  {
    tipo: 'RUT',
    requerido: false,
    fuertes: [/registro unico tributario/, /formulario del registro unico tributario/],
    debiles: [/\bdian\b/, /\b001\b/, /responsabilidades,? calidades y atributos/, /actividad economica/],
    archivo: /\brut\b/,
  },
  {
    tipo: 'Certificación bancaria',
    requerido: false,
    fuertes: [/certificacion bancaria/, /(cuenta de ahorros|cuenta corriente) (no\.?|numero|n°)/],
    debiles: [/\bbanco\b|bancolombia|davivienda|bbva|banco de bogota|nequi/, /titular/, /se encuentra (activa|vigente)/],
    archivo: /banc/,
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
    fuertes: [/cedula de ciudadania/, /identificacion personal/],
    debiles: [/republica de colombia/, /registraduria/, /fecha de nacimiento/, /lugar de expedicion/],
    archivo: /cedula|\bcc\b|identidad|documento/,
  },
  {
    tipo: 'Contrato',
    requerido: false,
    fuertes: [/contrato de prestacion de servicios/, /el contratista se obliga/],
    debiles: [/clausula/, /objeto del contrato/, /plazo de ejecucion/],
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

// Con qué operador de PILA se pagó la planilla, según el pie de página o el
// membrete que trae cada uno en su PDF -- para que "Certificado de aportes"
// (ver server/contratacion-certificados.ts) ofrezca directo el botón del
// portal correcto, sin que la persona tenga que adivinar cuál es.
export const OPERADORES_PLANILLA = ['soi', 'aportesenlinea', 'asopagos'] as const;
export type OperadorPlanilla = (typeof OPERADORES_PLANILLA)[number];

const PATRONES_OPERADOR: Record<OperadorPlanilla, RegExp[]> = {
  soi: [/ach colombia/, /achcolombia/, /nuevosoi/, /\bsoi\b/],
  aportesenlinea: [/aportes en linea/, /aportesenlinea/],
  asopagos: [/asopagos/, /enlace-?apb/, /\binterssi\b/],
};

// null si no se reconoce ninguno, o si el texto menciona más de uno (más
// vale no adivinar que ofrecer el botón equivocado).
export function identificarOperadorPlanilla(textoOcr: string): OperadorPlanilla | null {
  const texto = normalizeText(textoOcr);
  const encontrados = OPERADORES_PLANILLA.filter((op) => PATRONES_OPERADOR[op].some((re) => re.test(texto)));
  return encontrados.length === 1 ? encontrados[0] : null;
}
