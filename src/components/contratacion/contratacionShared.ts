// Tipos y utilidades de Contratación. Las opciones y columnas de la plantilla
// viven en server/contratacion-plantilla.ts.

export {
  CAMPO_CUENTA_LABEL, CHECKLIST_CONTRATISTA, DOCUMENTOS_CONTRATACION, DOCUMENTOS_OPCIONES, calcularCuentas, ESTADOS_CUENTA, camposFaltantes, camposRequeridos, normalizeText,
} from '../../../server/contratacion-plantilla';
export type { CalculoCuentas, CampoCuenta, ChecklistKey, DocumentoContratacionKey } from '../../../server/contratacion-plantilla';
import type { ChecklistKey } from '../../../server/contratacion-plantilla';
import type { DatosArl } from '../../../server/contratacion-arl';

// Un punto marcado del checklist: quién (correo y nombre) y cuándo.
export interface PuntoChecklist { por: string | null; nombre: string; en: string }

export interface CuentaCobro {
  id: string;
  contratistaId: string;
  numero: number;
  periodo: string; // YYYY-MM
  estado: string;
  fechaRecepcion: string | null;
  fechaDevolucion: string | null;
  motivoDevolucion: string;
  fechaRecepcionCorregida: string | null;
  fechaAprobacionEjecucion: string | null;
  fechaAprobacionJuridica: string | null;
  fechaEnvioPago: string | null;
  observaciones: string;
  devoluciones: Devolucion[]; // de la primera a la última
}

// Cada devolución queda guardada; los campos de devolución de la cuenta son
// los de la última.
export interface Devolucion {
  numero: number;
  fechaDevolucion: string | null;
  motivo: string;
  fechaRecepcionCorregida: string | null;
  registradaPor: string;
  registradaEn: string | null;
}

// Observación del proceso de contratación que sigue sin subsanar.
export interface ObservacionPendiente {
  id: string;
  texto: string;
  documentos: { key: string; label: string; nota: string }[];
  autor: string;
  fecha: string; // "YYYY-MM-DD HH:MM", hora de Bogotá
}

// Los datos de la plantilla ARL (DatosArl) vienen sueltos, como el resto de la ficha.
export interface Contratista extends DatosArl {
  id: string;
  projectId: string;
  numero: number;
  nombres: string;
  apellidos: string;
  cedula: string;
  celular: string;
  celular2: string;
  cargo: string;
  municipio: string;
  eps: string;
  fechaExpedicionCedula: string | null;
  honorarios: number | null;
  fechaSolicitudDocumentos: string | null;
  documentosCompletos: string;
  fechaSolicitudJuridica: string | null;
  fechaRecepcionContrato: string | null;
  numeroContrato: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  fechaLiquidacion: string | null; // si el contrato se liquida antes de la fecha de fin
  motivoLiquidacion: string;
  observaciones: string;
  carpetaDrive: string; // enlace a su carpeta de Drive (Cuenta #N y documentos generales)
  checklist: Partial<Record<ChecklistKey, PuntoChecklist>>; // los puntos sin marcar no vienen
  observacionesPendientes: ObservacionPendiente[]; // de la más antigua a la más reciente
  cuentas: CuentaCobro[]; // de la más reciente a la más antigua
}

export const ESTADO_STYLE: Record<string, string> = {
  'Pendiente por radicar': 'bg-slate-100 text-slate-700 border-slate-200',
  'Recibida': 'bg-sky-50 text-sky-800 border-sky-200',
  'En revisión': 'bg-amber-50 text-amber-800 border-amber-200',
  'Devuelta con observaciones': 'bg-rose-50 text-rose-700 border-rose-200',
  'Corregida / recibida de nuevo': 'bg-violet-50 text-violet-800 border-violet-200',
  'Aprobada': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Enviada a pago': 'bg-teal-50 text-teal-800 border-teal-200',
  'Pagada': 'bg-teal-700 text-white border-teal-700',
};

export const DOCUMENTOS_STYLE: Record<string, string> = {
  'Sí': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'No': 'bg-rose-50 text-rose-700 border-rose-200',
  'Pendiente': 'bg-amber-50 text-amber-800 border-amber-200',
};

export type FechaCuenta = 'fechaRecepcion' | 'fechaDevolucion' | 'fechaRecepcionCorregida' | 'fechaAprobacionEjecucion' | 'fechaAprobacionJuridica' | 'fechaEnvioPago';

// "Aprobada" tiene dos campos (área de ejecución y área jurídica): al elegir
// el estado directamente (sin pasar por un paso puntual de la línea de
// tiempo) se proponen los dos de una vez.
const FECHA_POR_ESTADO: Record<string, FechaCuenta[]> = {
  'Recibida': ['fechaRecepcion'],
  'Devuelta con observaciones': ['fechaDevolucion'],
  'Corregida / recibida de nuevo': ['fechaRecepcionCorregida'],
  'Aprobada': ['fechaAprobacionEjecucion', 'fechaAprobacionJuridica'],
  'Enviada a pago': ['fechaEnvioPago'],
};

export function todayIso(): string {
  return new Date().toLocaleDateString('en-CA');
}

// Al cambiar de estado se propone la fecha de hoy en la columna que
// corresponde, solo si estaba vacía -- nunca pisa una fecha ya registrada.
// `campo` fija cuál de los campos del estado se propone (p. ej. el paso de
// la línea de tiempo en el que se dio clic); sin él se proponen todos los
// del estado (p. ej. al elegirlo desde la lista desplegable).
export function cambioDeEstado(cuenta: { [K in FechaCuenta]: string | null }, estado: string, campo?: FechaCuenta): Partial<CuentaCobro> {
  const campos = campo ? [campo] : FECHA_POR_ESTADO[estado] ?? [];
  const cambios: Partial<Record<FechaCuenta, string>> = {};
  for (const c of campos) if (!cuenta[c]) cambios[c] = todayIso();
  return { estado, ...cambios };
}

// Los pone la sección Devoluciones, no el selector de estado.
export const ESTADOS_DE_DEVOLUCION: string[] = ['Devuelta con observaciones', 'Corregida / recibida de nuevo'];

export function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

// "2026-12-04 10:51" → "04/12/2026 10:51"
export const fmtMomento = (fecha: string) => `${fmtDate(fecha.slice(0, 10))} ${fecha.slice(11)}`;

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export function fmtPeriodo(periodo: string): string {
  const [y, m] = periodo.split('-');
  return `${MESES[Number(m) - 1] ?? m} ${y}`;
}

export function fmtMoney(value: number | null): string {
  return value === null ? '—' : `$ ${Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function fullName(c: { nombres: string; apellidos: string }): string {
  return `${c.nombres} ${c.apellidos}`.trim();
}

// La cuenta que se muestra en la tabla: la del mes elegido o, sin mes, la
// más reciente.
export function cuentaVisible(c: Contratista, periodo: string): CuentaCobro | null {
  return (periodo ? c.cuentas.find((cuenta) => cuenta.periodo === periodo) : c.cuentas[0]) ?? null;
}

export class ContratacionError extends Error {
  constructor(message: string, public needsGoogle: boolean) {
    super(message);
  }
}

// Al ir a Google por el permiso se sale de la página: aquí queda lo necesario
// para retomar la importación al volver (a /contratacion?hoja=…).
const PENDIENTE_KEY = 'contratacionHojaPendiente';

export function irAPermisoGoogle(projectId: string, url: string) {
  try { sessionStorage.setItem(PENDIENTE_KEY, JSON.stringify({ projectId, url })); } catch { /* sin sessionStorage se vuelve a pegar el enlace */ }
  window.location.href = '/api/auth/google/sheets-start';
}

export interface RegresoGoogle { resultado: string; projectId: string; url: string }

// Lee el resultado una sola vez y limpia la URL, para que recargar no repita.
export function tomarRegresoGoogle(): RegresoGoogle | null {
  const resultado = new URLSearchParams(window.location.search).get('hoja');
  if (!resultado) return null;
  window.history.replaceState(window.history.state, '', window.location.pathname);
  try {
    const pendiente = JSON.parse(sessionStorage.getItem(PENDIENTE_KEY) || 'null');
    sessionStorage.removeItem(PENDIENTE_KEY);
    if (pendiente?.projectId && pendiente?.url) return { resultado, projectId: String(pendiente.projectId), url: String(pendiente.url) };
  } catch { /* ignorar */ }
  return null;
}

export async function contratacionRequest<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', query: Record<string, string>, body?: unknown): Promise<T> {
  const response = await fetch(`/api/catalogs${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ContratacionError(payload?.errors?.[0] || 'No fue posible completar la operación.', Boolean(payload?.meta?.needsGoogle));
  return payload.data as T;
}
