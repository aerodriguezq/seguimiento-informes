// IBC (ingreso base de cotización) de la planilla de seguridad social frente
// al contrato del contratista.
//
// Regla para independientes con contrato de prestación de servicios
// personales (Ley 2277 de 2022, art. 89; UGPP, "ABC trabajador independiente
// con contrato de prestación de servicios", enero 2026):
// - Cotizan mes vencido sobre una base MÍNIMA del 40% del valor mensualizado
//   del contrato, sin IVA y sin restar costos.
// - El IBC no puede ser menor a 1 SMMLV ni mayor a 25 SMMLV.
// - Si el contrato empieza o termina dentro del mes, se cotiza por los días
//   (mes de 30 días) y el piso es el SMMLV proporcional a esos días.
// - Con varios contratos se cotiza por cada uno, así que un IBC MAYOR al
//   esperado no es un error (puede incluir otros ingresos); solo uno MENOR
//   hay que corregirlo.
//
// El IBC pagado se saca del texto del OCR buscando el valor cuya cotización
// a salud (12,5%) o a pensión (16%, o 17-18% con Fondo de Solidaridad)
// también aparece en la planilla. Así sirve igual para ACH SOI ("$ 1.782.400"),
// Aportes en Línea ("$1,750,905") y Asopagos ("933.816"), sin depender de
// cómo el OCR ordenó las columnas; formatos vistos en planillas reales de
// noviembre y diciembre de 2026.

import { periodosDePlanilla } from './contratacion-documentos-tipos.js';

// Salario mínimo mensual legal vigente por año.
// 2026: Decreto 1469 de 2025 (y el transitorio 0159 de 2026, mismo valor).
// 2027: acordado en la mesa de concertación el 15 de diciembre de 2026;
// confirmar con el decreto cuando salga (por eso va marcado provisional).
export const SMMLV: Record<number, number> = {
  2024: 1_300_000,
  2025: 1_423_500,
  2026: 1_750_905,
  2027: 1_927_746,
};
export const SMMLV_PROVISIONAL: ReadonlySet<number> = new Set([2027]);

export const PORCENTAJE_IBC_CONTRATO = 0.4;
export const TOPE_IBC_SMMLV = 25;
// Diferencias de redondeo de la PILA (el IBC va al peso; los aportes, a la
// centena) no deben marcar la cuenta para corregir.
export const TOLERANCIA_IBC = 1_000;

const TARIFA_SALUD = 0.125;
const TARIFAS_PENSION = [0.16, 0.17, 0.175, 0.18];

// Todos los valores en pesos que trae el texto: "$ 1.782.400", "$1,750,905",
// "933.816", "2.000.000,00" o sin separadores ("1750905").
export function montosEnTexto(textoOcr: string): number[] {
  const montos = new Set<number>();
  for (const m of textoOcr.matchAll(/\d[\d.,]*\d|\d/g)) {
    let token = m[0];
    const agrupado = token.match(/^(\d{1,3}(?:[.,]\d{3})+)(?:[.,]\d{1,2})?$/);
    if (agrupado) token = agrupado[1].replace(/[.,]/g, '');
    else if (!/^\d+$/.test(token)) continue;
    const valor = Number(token);
    if (Number.isFinite(valor) && valor > 0) montos.add(valor);
  }
  return [...montos];
}

const centenaArriba = (valor: number) => Math.ceil(valor / 100) * 100;

// ¿Aparece en la planilla una cotización de `tarifa` sobre `ibc`? (los
// operadores aproximan el aporte a la centena superior)
const tieneAporte = (montos: Set<number>, ibc: number, tarifa: number) => {
  const esperado = centenaArriba(ibc * tarifa);
  return [esperado, esperado - 100, esperado + 100, Math.round(ibc * tarifa)].some((valor) => montos.has(valor));
};

export interface IbcLeido {
  ibc: number | null; // null si no se encontró o hay más de un candidato
  candidatos: number[]; // los valores que parecen IBC (para mostrar si hay duda)
}

// El IBC que se pagó según la planilla. Prefiere el valor que tiene a la vez
// su aporte de salud y de pensión; si hay varios distintos (p. ej. una
// planilla con más de un cotizante), no adivina.
export function ibcDePlanilla(textoOcr: string): IbcLeido {
  const lista = montosEnTexto(textoOcr);
  const montos = new Set(lista);
  const conSalud: number[] = [];
  const conAmbos: number[] = [];
  for (const valor of lista) {
    if (valor < 30_000 || valor > 100_000_000) continue;
    const salud = tieneAporte(montos, valor, TARIFA_SALUD);
    const pension = TARIFAS_PENSION.some((tarifa) => tieneAporte(montos, valor, tarifa));
    if (salud && pension) conAmbos.push(valor);
    else if (salud || pension) conSalud.push(valor);
  }
  const candidatos = (conAmbos.length ? conAmbos : conSalud).sort((a, b) => b - a);
  return { ibc: candidatos.length === 1 ? candidatos[0] : null, candidatos };
}

const ultimoDiaDelMes = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();

// Días cotizables del contrato en el mes (meses de 30 días, como la PILA).
export function diasDelContratoEnMes(periodo: string, fechaInicio: string | null, fechaFin: string | null): number {
  const [anio, mes] = periodo.split('-').map(Number);
  const mismoMes = (fecha: string | null) => Boolean(fecha) && fecha!.slice(0, 7) === periodo;
  if (fechaInicio && fechaInicio.slice(0, 7) > periodo) return 0;
  if (fechaFin && fechaFin.slice(0, 7) < periodo) return 0;
  const desde = mismoMes(fechaInicio) ? Math.min(Number(fechaInicio!.slice(8, 10)), 30) : 1;
  let hasta = 30;
  if (mismoMes(fechaFin)) {
    const dia = Number(fechaFin!.slice(8, 10));
    hasta = dia >= ultimoDiaDelMes(anio, mes) ? 30 : Math.min(dia, 30);
  }
  return Math.max(0, hasta - desde + 1);
}

export interface CalculoIbc {
  periodo: string; // AAAA-MM con el que se calculó
  honorarios: number;
  dias: number;
  smmlv: number;
  smmlvProvisional: boolean;
  base40: number; // 40% de los honorarios por los días
  piso: number; // SMMLV por los días
  tope: number; // 25 SMMLV por los días
  esperado: number;
  regla: 'contrato' | 'piso' | 'tope';
}

export function ibcEsperado(datos: { honorarios: number | null; periodo: string; fechaInicio: string | null; fechaFin: string | null }): CalculoIbc | null {
  const { honorarios, periodo } = datos;
  if (!honorarios || honorarios <= 0) return null;
  const anio = Number(periodo.slice(0, 4));
  const smmlv = SMMLV[anio];
  if (!smmlv) return null;
  const dias = diasDelContratoEnMes(periodo, datos.fechaInicio, datos.fechaFin);
  if (dias <= 0) return null;
  const fraccion = dias / 30;
  const base40 = Math.round(honorarios * PORCENTAJE_IBC_CONTRATO * fraccion);
  const piso = Math.round(smmlv * fraccion);
  const tope = Math.round(smmlv * TOPE_IBC_SMMLV * fraccion);
  const esperado = Math.min(Math.max(base40, piso), tope);
  return {
    periodo, honorarios, dias, smmlv, smmlvProvisional: SMMLV_PROVISIONAL.has(anio), base40, piso, tope, esperado,
    regla: esperado === tope && base40 > tope ? 'tope' : esperado === piso && base40 < piso ? 'piso' : 'contrato',
  };
}

export type EstadoIbc = 'ok' | 'corregir' | 'sin_dato';

export interface RevisionIbc {
  estado: EstadoIbc;
  pagado: number | null;
  candidatos: number[];
  calculo: CalculoIbc | null;
  diferencia: number | null; // pagado - esperado
  motivo: string; // por qué no se pudo revisar, o el resumen de la revisión
}

const pesos = (valor: number) => `$${Math.round(valor).toLocaleString('es-CO')}`;

// Revisión del IBC de una planilla frente al contrato. `periodoCuenta` es el
// mes de la cuenta (AAAA-MM-DD o AAAA-MM); se usa el período de cotización de
// la propia planilla si lo trae, porque el pago es mes vencido.
export function revisarIbc(textoOcr: string, contrato: { honorarios: number | string | null; periodoCuenta: string | null; fechaInicio: string | null; fechaFin: string | null }): RevisionIbc {
  const leido = ibcDePlanilla(textoOcr);
  const periodo = periodosDePlanilla(textoOcr)[0] ?? contrato.periodoCuenta?.slice(0, 7) ?? null;
  const honorarios = contrato.honorarios === null || contrato.honorarios === '' ? null : Number(contrato.honorarios);
  const calculo = periodo ? ibcEsperado({ honorarios, periodo, fechaInicio: contrato.fechaInicio, fechaFin: contrato.fechaFin }) : null;
  const base = { pagado: leido.ibc, candidatos: leido.candidatos, calculo };
  if (leido.ibc === null) {
    const motivo = leido.candidatos.length > 1
      ? `La planilla trae varios IBC (${leido.candidatos.map(pesos).join(', ')}); revísalo a mano.`
      : 'No se pudo leer el IBC en la planilla; revísalo a mano.';
    return { ...base, estado: 'sin_dato', diferencia: null, motivo };
  }
  if (!calculo) {
    const motivo = !honorarios
      ? 'La ficha no tiene los honorarios mensuales; sin ellos no se puede calcular el IBC esperado.'
      : !periodo ? 'No se sabe de qué mes es la planilla.'
      : !SMMLV[Number(periodo.slice(0, 4))] ? `No hay salario mínimo cargado para ${periodo.slice(0, 4)}.`
      : 'El contrato no está vigente en el mes de la planilla.';
    return { ...base, estado: 'sin_dato', diferencia: null, motivo };
  }
  const diferencia = leido.ibc - calculo.esperado;
  if (diferencia < -TOLERANCIA_IBC) {
    return { ...base, estado: 'corregir', diferencia, motivo: `El IBC pagado (${pesos(leido.ibc)}) es menor al que exige el contrato (${pesos(calculo.esperado)}): faltan ${pesos(-diferencia)} de base.` };
  }
  const motivo = diferencia > TOLERANCIA_IBC
    ? `Pagó sobre ${pesos(leido.ibc)}, más que el mínimo de ${pesos(calculo.esperado)} (está permitido).`
    : 'El IBC pagado corresponde al contrato.';
  return { ...base, estado: 'ok', diferencia, motivo };
}

// La revisión que se muestra en la cuenta: la de la planilla pagada (no la
// liquidación sin pagar) que se pudo revisar; si hay varias, la peor.
export function resumenIbc(documentos: { tipo: string | null; clasePlanilla: string | null; ibc: RevisionIbc | null }[]): RevisionIbc | null {
  const planillas = documentos.filter((doc) => doc.tipo === 'Planilla de seguridad social' && doc.ibc);
  const pagadas = planillas.filter((doc) => doc.clasePlanilla !== 'liquidacion');
  const lista = (pagadas.length ? pagadas : planillas).map((doc) => doc.ibc!);
  if (!lista.length) return null;
  const orden: Record<EstadoIbc, number> = { corregir: 0, ok: 1, sin_dato: 2 };
  return [...lista].sort((a, b) => orden[a.estado] - orden[b.estado])[0];
}
