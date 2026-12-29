import { esObservacionArl } from '../../../server/contratacion-arl';
import type { Contratista, CuentaCobro, ObservacionPendiente } from './contratacionShared';

// Semáforo de los trámites de Contratación: cuántos días hábiles lleva
// abierto cada uno. Hasta 1 día verde, 2 amarillo, 3 o más rojo. Módulo puro.

const iso = (d: Date) => d.toISOString().slice(0, 10);
const enUtc = (fecha: string) => new Date(`${fecha}T00:00:00Z`);
const sumar = (d: Date, dias: number) => new Date(d.getTime() + dias * 86_400_000);

// Domingo de Pascua (algoritmo gregoriano anónimo).
function pascua(anio: number): Date {
  const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(anio, Math.floor(n / 31) - 1, (n % 31) + 1));
}

const FIJOS = ['01-01', '05-01', '07-20', '08-07', '12-08', '12-25'];
const TRASLADADOS = ['01-06', '03-19', '06-29', '08-15', '10-12', '11-01', '11-11']; // pasan al lunes siguiente
const DESDE_PASCUA = [-3, -2, 43, 64, 71]; // Jueves y Viernes Santo, Ascensión, Corpus Christi, Sagrado Corazón

// Festivos de Colombia (Ley 51 de 1983). Se calculan para cualquier año: no
// hay lista que actualizar; solo se toca si una ley cambia los festivos.
const porAnio = new Map<number, Set<string>>();
export function festivosColombia(anio: number): Set<string> {
  let festivos = porAnio.get(anio);
  if (!festivos) {
    const domingo = pascua(anio);
    festivos = new Set([
      ...FIJOS.map((dia) => `${anio}-${dia}`),
      ...TRASLADADOS.map((dia) => { const d = enUtc(`${anio}-${dia}`); return iso(sumar(d, (8 - d.getUTCDay()) % 7)); }),
      ...DESDE_PASCUA.map((dias) => iso(sumar(domingo, dias))),
    ]);
    porAnio.set(anio, festivos);
  }
  return festivos;
}

// Días hábiles transcurridos: no cuenta el día en que empezó. De viernes a
// lunes hay 1.
export function diasHabiles(desde: string, hasta: string): number {
  const fin = enUtc(hasta);
  let dias = 0;
  for (let d = sumar(enUtc(desde), 1); d <= fin; d = sumar(d, 1)) {
    const semana = d.getUTCDay();
    if (semana !== 0 && semana !== 6 && !festivosColombia(d.getUTCFullYear()).has(iso(d))) dias += 1;
  }
  return dias;
}

export type ColorSemaforo = 'verde' | 'amarillo' | 'rojo' | 'gris';

export interface Tramite {
  nombre: string;
  desdeQue: string; // la fecha desde la que se cuenta, en palabras
  desde: string | null;
  dias: number | null; // null = falta la fecha de inicio
  color: ColorSemaforo;
}

export function tramite(nombre: string, desdeQue: string, desde: string | null, hoy: string): Tramite {
  const dias = desde ? diasHabiles(desde, hoy) : null;
  return { nombre, desdeQue, desde, dias, color: dias === null ? 'gris' : dias <= 1 ? 'verde' : dias === 2 ? 'amarillo' : 'rojo' };
}

// Cada función devuelve null si el trámite no está abierto.
export const tramiteDocumentos = (c: Contratista, hoy: string) => (
  c.documentosCompletos === 'Sí' ? null : tramite('Documentos completos', 'la solicitud de documentos', c.fechaSolicitudDocumentos, hoy));

export const tramiteJuridica = (c: Contratista, hoy: string) => (
  c.fechaSolicitudJuridica && !c.fechaRecepcionContrato ? tramite('Contrato en jurídica', 'la solicitud a jurídica', c.fechaSolicitudJuridica, hoy) : null);

export const tramiteArl = (c: Contratista, hoy: string) => (
  c.checklist?.arl ? null : tramite('Afiliación a la ARL', 'la recepción del contrato', c.fechaRecepcionContrato, hoy));

export const tramiteObservacion = (o: ObservacionPendiente, hoy: string) => tramite('Subsanación', 'la observación', o.fecha.slice(0, 10), hoy);

export const tramiteCuenta = (cuenta: CuentaCobro | null | undefined, hoy: string) => (
  cuenta?.estado === 'Devuelta con observaciones' ? tramite('Cuenta devuelta', 'la devolución', cuenta.fechaDevolucion, hoy) : null);

export const observacionesArl = (c: Contratista) => c.observacionesPendientes.filter(esObservacionArl);
export const otrasObservaciones = (c: Contratista) => c.observacionesPendientes.filter((o) => !esObservacionArl(o));

// El que lleva más días; uno sin fecha solo queda si no hay otro con fecha.
export function masAtrasado(tramites: (Tramite | null)[]): Tramite | null {
  return tramites.reduce<Tramite | null>((peor, t) => (t && (!peor || (t.dias ?? -1) > (peor.dias ?? -1)) ? t : peor), null);
}

export const tramiteSubsanacion = (observaciones: ObservacionPendiente[], hoy: string) => masAtrasado(observaciones.map((o) => tramiteObservacion(o, hoy)));

// Para ordenar: primero los de más días, después los sin fecha y al final
// quien no tiene nada abierto.
export const pesoAtraso = (t: Tramite | null) => (t ? t.dias ?? -0.5 : -1);
