import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, FileDown, Loader2, Paperclip } from 'lucide-react';
import { contratacionRequest } from './contratacionShared';
import { datosEpsParaPortal, opcionEpsSoi, opcionSoiDeCodigo } from '../../../server/contratacion-eps';

// Certificado de aportes a seguridad social de la persona, para el mes de la
// cuenta, desde el portal del operador con que pagó la planilla. Ninguno de
// los tres se puede consultar ya desde el servidor:
// - ACH SOI: desde el 2026-12-16 pide verificar el navegador (Radware).
// - Aportes en Línea: su formulario tiene reCAPTCHA.
// - Asopagos: su formulario tiene un captcha de imagen.
// Por eso cada botón abre el portal en el navegador de la persona y, con los
// ayudantes de public/userscripts instalados (Tampermonkey, una sola vez; la
// app los sirve en /userscripts/… para instalarlos con un clic),
// el formulario queda lleno. En ACH SOI además, al descargar el PDF, el
// userscript se lo devuelve a esta pestaña y la app lo sube sola a la
// carpeta de Drive de la cuenta (recibirCertificado, más abajo).
//
// Cómo viajan los datos a cada portal:
// - ACH SOI y Asopagos: por window.name. Se abre la pestaña vacía, se le pone
//   el dato y luego se navega: window.name sobrevive a las redirecciones
//   dentro de la misma pestaña (la verificación de SOI, la portada de
//   Asopagos), sin depender de que corra ningún script ahí.
// - Aportes en Línea: en el fragmento de la URL (#...), que nunca llega a su
//   servidor.

const SOI_URL = 'https://servicio.nuevosoi.com.co/soi/consultarplanillas.do';
const SOI_ORIGEN = 'https://servicio.nuevosoi.com.co';
const ASOPAGOS_URL = 'https://www.enlace-apb.com/interssi/';
const APORTES_URL = 'https://empresas.aportesenlinea.com/Autoservicio/CertificadoAportes.aspx';

export const EVENTO_CERTIFICADO = 'contratacion:certificado-subido';
export const EVENTO_DOCUMENTOS = 'contratacion:documentos-actualizados';

export interface ResumenPlanilla { operador: string | null; periodo: string | null; eps: string | null; cedula?: string | null; epsSoi?: string | null; epsCodigo?: string | null }
export interface CertificadoSubido { cuentaId: string; ok: boolean; nombreArchivo?: string; enlace?: string | null; mensaje?: string }

type Operador = 'soi' | 'aportesenlinea' | 'asopagos';
const NOMBRE_OPERADOR: Record<Operador, string> = { soi: 'ACH SOI', aportesenlinea: 'Aportes en Línea', asopagos: 'Asopagos' };
const OPERADORES: Operador[] = ['soi', 'aportesenlinea', 'asopagos'];

interface DatosConsulta { cedula: string; eps: string; mes: number; anio: number; epsSoi?: string | null; epsCodigo?: string | null }

// Certificados de SOI que esta pestaña está esperando: token → a qué cuenta
// subirlo. En sessionStorage para que sobreviva si la persona recarga la app
// mientras está en ACH SOI.
// `datos` es lo mismo que viaja en window.name: si se pierde en el camino
// (la verificación de ACH SOI pasa por otro sitio), el ayudante lo pide aquí.
interface Pendiente { contratistaId: string; cuentaId: string; cedula: string; creado: number; datos?: Record<string, unknown> }
const PENDIENTES_KEY = 'certificadosSoiPendientes';
const VIGENCIA_MS = 3 * 60 * 60 * 1000;

function leerPendientes(): Record<string, Pendiente> {
  try {
    const todos = JSON.parse(sessionStorage.getItem(PENDIENTES_KEY) || '{}') as Record<string, Pendiente>;
    return Object.fromEntries(Object.entries(todos).filter(([, p]) => Date.now() - p.creado < VIGENCIA_MS));
  } catch {
    return {};
  }
}

function guardarPendientes(pendientes: Record<string, Pendiente>) {
  try { sessionStorage.setItem(PENDIENTES_KEY, JSON.stringify(pendientes)); } catch { /* sin sessionStorage solo se pierde si se recarga */ }
}

const nuevoToken = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

function abrirConNombre(url: string, nombre: string) {
  const ventana = window.open('', '_blank');
  if (!ventana) {
    window.open(url, '_blank', 'noreferrer');
    return;
  }
  ventana.name = nombre;
  ventana.location.href = url;
}

function abrirSOI(datos: DatosConsulta, destino: { contratistaId: string; cuentaId: string }) {
  const token = nuevoToken();
  const paraElAyudante = {
    app: 'seguimiento-informes', portal: 'soi', version: 2,
    cedula: datos.cedula, ...datosEpsParaPortal(datos.eps, datos.epsCodigo), ...(datos.epsSoi ? { epsSoi: datos.epsSoi } : {}),
    mes: String(datos.mes), anio: String(datos.anio), token, origen: window.location.origin,
  };
  guardarPendientes({ ...leerPendientes(), [token]: { ...destino, cedula: datos.cedula, creado: Date.now(), datos: paraElAyudante } });
  abrirConNombre(SOI_URL, JSON.stringify(paraElAyudante));
}

function abrirAsopagos(datos: DatosConsulta) {
  abrirConNombre(ASOPAGOS_URL, JSON.stringify({ cedula: datos.cedula, mes: String(datos.mes).padStart(2, '0'), anio: String(datos.anio) }));
}

// Lleva lo que haya: sin EPS o sin fecha de expedición igual se llenan la
// cédula y el período. El mes va sin cero: las opciones del formulario real
// son "1".."12" (se ven "01".."12").
function urlAportesEnLinea(datos: DatosConsulta & { fechaExpedicionCedula: string | null }): string {
  const params = new URLSearchParams();
  if (datos.cedula) params.set('cedula', datos.cedula);
  if (datos.eps) params.set('eps', datos.eps);
  if (datos.fechaExpedicionCedula) params.set('fechaExp', datos.fechaExpedicionCedula.replace(/-/g, '/')); // AAAA/MM/DD
  params.set('mes', String(datos.mes));
  params.set('anio', String(datos.anio));
  return `${APORTES_URL}#${params.toString()}`;
}

function aBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binario = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binario);
}

// El userscript de ACH SOI manda aquí el PDF que la persona descargó. Solo
// se acepta de ACH SOI y con un token que esta pestaña generó al abrirlo.
async function recibirCertificado(event: MessageEvent) {
  if (event.origin !== SOI_ORIGEN) return;
  const datos = event.data;
  if (!datos || datos.app !== 'seguimiento-informes' || datos.tipo !== 'certificado-pdf' || typeof datos.token !== 'string') return;
  const responder = (respuesta: Record<string, unknown>) => {
    (event.source as Window | null)?.postMessage({ app: 'seguimiento-informes', tipo: 'certificado-resultado', token: datos.token, ...respuesta }, event.origin);
  };
  const pendientes = leerPendientes();
  const pendiente = pendientes[datos.token];
  if (!pendiente) {
    responder({ ok: false, mensaje: 'La app ya no esperaba este certificado (¿se abrió desde otra pestaña o pasaron más de 3 horas?). Súbelo a mano a la carpeta de Drive de la cuenta.' });
    return;
  }
  const avisar = (detalle: Omit<CertificadoSubido, 'cuentaId'>) => {
    window.dispatchEvent(new CustomEvent<CertificadoSubido>(EVENTO_CERTIFICADO, { detail: { cuentaId: pendiente.cuentaId, ...detalle } }));
  };
  const cedula = String(datos.cedula ?? '').replace(/\D/g, '');
  const mes = Number(datos.mes);
  const anio = Number(datos.anio);
  if (!(datos.pdf instanceof ArrayBuffer) || !mes || !anio) {
    responder({ ok: false, mensaje: 'No llegó el PDF completo.' });
    return;
  }
  if (cedula && cedula !== pendiente.cedula.replace(/\D/g, '')) {
    const mensaje = `El certificado es de la cédula ${cedula}, no de la persona de esta cuenta (${pendiente.cedula}). No se subió.`;
    responder({ ok: false, mensaje });
    avisar({ ok: false, mensaje });
    return;
  }
  responder({ estado: 'subiendo' });
  try {
    const resultado = await contratacionRequest<{ nombreArchivo: string; enlace: string | null; reemplazado: boolean }>('POST', {}, {
      kind: 'contratacionCertificado',
      data: { contratistaId: pendiente.contratistaId, cuentaId: pendiente.cuentaId, portal: 'soi', mes, anio, archivoBase64: aBase64(datos.pdf) },
    });
    delete pendientes[datos.token];
    guardarPendientes(pendientes);
    responder({ ok: true, nombreArchivo: resultado.nombreArchivo, enlace: resultado.enlace, reemplazado: resultado.reemplazado });
    avisar({ ok: true, nombreArchivo: resultado.nombreArchivo, enlace: resultado.enlace });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : 'No fue posible subirlo a Drive.';
    responder({ ok: false, mensaje });
    avisar({ ok: false, mensaje });
  }
}

// El ayudante de ACH SOI no recibió los datos por window.name: se le
// entregan los de la consulta más reciente que abrió esta pestaña.
function entregarDatosSOI(event: MessageEvent) {
  if (event.origin !== SOI_ORIGEN || event.data?.app !== 'seguimiento-informes' || event.data?.tipo !== 'soi-pedir-datos') return;
  const ultima = Object.values(leerPendientes()).filter((p) => p.datos).sort((a, b) => b.creado - a.creado)[0];
  (event.source as Window | null)?.postMessage({ app: 'seguimiento-informes', tipo: 'soi-datos', datos: ultima?.datos ?? null }, event.origin);
}

// Se escucha mientras la app esté abierta (no solo mientras se ve la
// cuenta): la persona puede seguir navegando mientras descarga en ACH SOI.
if (typeof window !== 'undefined') {
  window.addEventListener('message', (event) => { void recibirCertificado(event); });
  window.addEventListener('message', entregarDatosSOI);
}

// ¿Está instalado en este navegador el ayudante (userscript) de cada
// portal? Cada uno, al correr en la app, marca <html data-ayudante-soi="2.2.0">
// y avisa con el evento "ayudantes-portales". Si a los 2 s no hay marca, se
// da por no instalado y se muestra cómo instalarlo; si la versión es anterior
// a la mínima, cómo actualizarlo.
const VERSION_MINIMA: Record<Operador, string> = { soi: '2.5.0', aportesenlinea: '1.2.0', asopagos: '3.2.0' };
function versionVieja(instalada: string, minima: string): boolean {
  const a = instalada.split('.').map(Number);
  const b = minima.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
  }
  return false;
}
type EstadoAyudante = 'ok' | 'falta' | 'viejo' | undefined;
const ARCHIVO_AYUDANTE: Record<Operador, string> = {
  soi: '/userscripts/soi-certificado-autofill.user.js',
  aportesenlinea: '/userscripts/aportes-en-linea-autofill.user.js',
  asopagos: '/userscripts/asopagos-certificado-autofill.user.js',
};
const TAMPERMONKEY_URL = 'https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo';

function useAyudantes(): Record<Operador, EstadoAyudante> {
  const leer = (definitivo: boolean) => Object.fromEntries(OPERADORES.map((op) => {
    const version = document.documentElement.getAttribute(`data-ayudante-${op}`);
    if (version !== null) return [op, versionVieja(version, VERSION_MINIMA[op]) ? 'viejo' : 'ok'];
    return [op, definitivo ? 'falta' : undefined];
  })) as Record<Operador, EstadoAyudante>;
  const [estado, setEstado] = useState(() => leer(false));
  useEffect(() => {
    const actualizar = () => setEstado(leer(true));
    window.addEventListener('ayudantes-portales', actualizar);
    const espera = window.setTimeout(actualizar, 2000);
    return () => { window.removeEventListener('ayudantes-portales', actualizar); window.clearTimeout(espera); };
  }, []);
  return estado;
}

const InstalarAyudantes: React.FC<{ faltan: Operador[]; actualizar?: boolean }> = ({ faltan, actualizar = false }) => (
  <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900" role="note" aria-label={actualizar ? 'Actualizar el ayudante' : 'Instalar el ayudante'}>
    <p className="font-semibold">
      {actualizar
        ? <>El ayudante de {faltan.map((op) => NOMBRE_OPERADOR[op]).join(' y ')} de este navegador es una versión anterior: puede dejar el portal vacío. Actualízalo (abajo, «Instalar» reemplaza el anterior).</>
        : <>Falta instalar en este navegador el ayudante de {faltan.map((op) => NOMBRE_OPERADOR[op]).join(' y ')}: sin él, el portal abre vacío{faltan.includes('soi') ? ' y el PDF no se sube solo a Drive' : ''}.</>}
    </p>
    <ol className="mt-1.5 list-decimal space-y-1 pl-4">
      <li>
        Instala la extensión <a href={TAMPERMONKEY_URL} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">Tampermonkey</a> (una sola vez).
        En Chrome, abre los detalles de la extensión y activa «Permitir secuencias de comandos de usuario» (en versiones anteriores, el «Modo de desarrollador» en chrome://extensions).
      </li>
      <li>
        Dale clic aquí y, en la pestaña que abre Tampermonkey, «Instalar»:
        <span className="mt-1 flex flex-wrap gap-1.5">
          {faltan.map((op) => (
            <a key={op} href={ARCHIVO_AYUDANTE[op]} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-1 font-bold text-white hover:bg-amber-700">
              <Download className="h-3 w-3" /> Instalar ayudante de {NOMBRE_OPERADOR[op]}
            </a>
          ))}
        </span>
      </li>
      <li>Recarga esta página: este aviso desaparece cuando el ayudante quedó instalado. Se actualiza solo cuando haya versiones nuevas.</li>
    </ol>
  </div>
);

// Operador elegido a mano cuando el OCR no lo reconoce (por cuenta, en este
// navegador).
const ELEGIDO_KEY = (cuentaId: string) => `certificadoOperador:${cuentaId}`;
function operadorElegido(cuentaId: string): Operador | null {
  try {
    const valor = localStorage.getItem(ELEGIDO_KEY(cuentaId));
    return (OPERADORES as string[]).includes(valor ?? '') ? (valor as Operador) : null;
  } catch {
    return null;
  }
}
function guardarOperadorElegido(cuentaId: string, op: Operador | null) {
  try {
    if (op) localStorage.setItem(ELEGIDO_KEY(cuentaId), op);
    else localStorage.removeItem(ELEGIDO_KEY(cuentaId));
  } catch { /* sin localStorage se elige cada vez */ }
}

const NOMBRES_MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

interface CertificadoAportesProps {
  contratistaId: string;
  cuentaId: string;
  cedula: string;
  eps: string;
  fechaExpedicionCedula: string | null;
  mes: string; // para el aria-label, p.ej. "diciembre 2026"
  periodoMes: number; // 1-12, el de la cuenta
  periodoAnio: number;
  canUsar: boolean;
}

export const CertificadoAportes: React.FC<CertificadoAportesProps> = ({ contratistaId, cuentaId, cedula, eps, fechaExpedicionCedula, mes, periodoMes, periodoAnio, canUsar }) => {
  const [planilla, setPlanilla] = useState<ResumenPlanilla | null | undefined>(undefined); // undefined = aún sin cargar
  const [elegido, setElegido] = useState<Operador | null>(() => operadorElegido(cuentaId));
  const [error, setError] = useState<{ mensaje: string } | null>(null);
  const [subido, setSubido] = useState<{ nombreArchivo: string; enlace: string | null } | null>(null);
  const [esperando, setEsperando] = useState(false);
  const [subiendoManual, setSubiendoManual] = useState(false);
  const archivoRef = useRef<HTMLInputElement>(null);
  const ayudantes = useAyudantes();

  useEffect(() => {
    let vivo = true;
    contratacionRequest<{ planilla: ResumenPlanilla | null }>('GET', { kind: 'contratacionDocumentos', cuentaId })
      .then((data) => { if (vivo) setPlanilla(data.planilla ?? null); })
      .catch(() => { if (vivo) setPlanilla(null); });
    const alActualizar = (e: Event) => {
      const detalle = (e as CustomEvent<{ cuentaId: string; planilla: ResumenPlanilla | null }>).detail;
      if (detalle.cuentaId === cuentaId) setPlanilla(detalle.planilla);
    };
    const alSubir = (e: Event) => {
      const detalle = (e as CustomEvent<CertificadoSubido>).detail;
      if (detalle.cuentaId !== cuentaId) return;
      setEsperando(false);
      if (detalle.ok) {
        setError(null);
        setSubido({ nombreArchivo: detalle.nombreArchivo ?? '', enlace: detalle.enlace ?? null });
      } else {
        setError({ mensaje: detalle.mensaje ?? 'No fue posible subirlo a Drive.' });
      }
    };
    window.addEventListener(EVENTO_DOCUMENTOS, alActualizar);
    window.addEventListener(EVENTO_CERTIFICADO, alSubir);
    return () => {
      vivo = false;
      window.removeEventListener(EVENTO_DOCUMENTOS, alActualizar);
      window.removeEventListener(EVENTO_CERTIFICADO, alSubir);
    };
  }, [cuentaId]);

  if (!canUsar) return null;

  // EPS y período: los de la ficha y la cuenta, o los que dice la planilla
  // ya leída (la mayoría del personal no tiene la EPS en la ficha, y la
  // planilla de la cuenta suele ser del mes anterior: mes vencido).
  const cedulaFicha = cedula.replace(/\D/g, '');
  const cedulaUsada = cedulaFicha || planilla?.cedula || '';
  const cedulaDeLaPlanilla = !cedulaFicha && Boolean(planilla?.cedula);
  // La EPS: la de la planilla primero. El certificado se filtra por la EPS a
  // la que se pagó; si la ficha dice otra, ACH SOI responde que no hay datos.
  const epsUsada = planilla?.eps || eps || '';
  const epsDeLaPlanilla = Boolean(planilla?.eps);
  const epsFichaDistinta = Boolean(planilla?.eps && eps && opcionEpsSoi(eps) !== opcionEpsSoi(planilla.eps));
  const cedulaFichaDistinta = Boolean(cedulaFicha && planilla?.cedula && planilla.cedula !== cedulaFicha);
  // La EPS se busca en ACH SOI por el código de la administradora que trae
  // la planilla (p. ej. ESSC07, la subsidiada de Mutual Ser); solo si la
  // planilla no lo trae, por el nombre de la EPS.
  const epsCodigo = planilla?.epsCodigo || null;
  const epsSoiDeLaPlanilla = planilla?.epsSoi || (epsCodigo ? opcionSoiDeCodigo(epsCodigo) : null);
  const epsEnSoi = epsSoiDeLaPlanilla || (!epsCodigo && epsUsada ? opcionEpsSoi(epsUsada) : null);
  const [anioUsado, mesUsado] = planilla?.periodo ? planilla.periodo.split('-').map(Number) : [periodoAnio, periodoMes];
  const periodoDeLaPlanilla = Boolean(planilla?.periodo) && (anioUsado !== periodoAnio || mesUsado !== periodoMes);
  const datos: DatosConsulta = { cedula: cedulaUsada, eps: epsUsada, mes: mesUsado, anio: anioUsado, epsSoi: epsEnSoi, epsCodigo };
  // Solo el portal con que se pagó la planilla subida en Documentos (lo
  // dice el OCR, también si el tipo se marcó a mano). Si no se reconoce, la
  // persona lo elige una vez y queda guardado para esta cuenta.
  const detectado = (OPERADORES as string[]).includes(planilla?.operador ?? '') ? (planilla!.operador as Operador) : null;
  // El operador elegido a mano sirve aunque todavía no haya planilla leída
  // (o nunca la haya): la persona puede saber de memoria por dónde paga.
  const operador = detectado ?? (planilla !== undefined ? elegido : null);
  const elegir = (op: Operador | null) => {
    setElegido(op);
    guardarOperadorElegido(cuentaId, op);
  };

  const abrir = (op: Operador) => {
    setError(null);
    setSubido(null);
    if (op === 'soi') {
      abrirSOI(datos, { contratistaId, cuentaId });
      setEsperando(true);
    } else if (op === 'asopagos') {
      abrirAsopagos(datos);
    } else {
      window.open(urlAportesEnLinea({ ...datos, fechaExpedicionCedula }), '_blank', 'noreferrer');
    }
  };

  // Para Aportes en Línea y Asopagos (captcha: no hay forma de automatizar la
  // descarga) y como respaldo de ACH SOI: la persona descarga el PDF en el
  // portal y lo adjunta aquí a mano, en vez de subirlo ella misma a Drive.
  const subirManual = async (op: Operador, archivo: File) => {
    setError(null);
    setSubido(null);
    if (archivo.type && archivo.type !== 'application/pdf') {
      setError({ mensaje: 'Ese archivo no es un PDF.' });
      return;
    }
    setSubiendoManual(true);
    try {
      const buffer = await archivo.arrayBuffer();
      const resultado = await contratacionRequest<{ nombreArchivo: string; enlace: string | null }>('POST', {}, {
        kind: 'contratacionCertificado',
        data: { contratistaId, cuentaId, portal: op, mes: mesUsado, anio: anioUsado, archivoBase64: aBase64(buffer) },
      });
      setSubido({ nombreArchivo: resultado.nombreArchivo, enlace: resultado.enlace });
      // Para que "Documentos en Drive" lo recoja y lo lea con OCR de una vez.
      window.dispatchEvent(new CustomEvent<CertificadoSubido>(EVENTO_CERTIFICADO, { detail: { cuentaId, ok: true, nombreArchivo: resultado.nombreArchivo, enlace: resultado.enlace } }));
    } catch (e) {
      setError({ mensaje: e instanceof Error ? e.message : 'No fue posible subirlo a Drive.' });
    } finally {
      setSubiendoManual(false);
    }
  };

  const BOTON_PRINCIPAL = 'inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px]! font-bold! text-white hover:bg-blue-700';
  const BOTON = 'inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50 disabled:opacity-50';
  const faltaParaAportes = [!epsUsada && 'la EPS', !fechaExpedicionCedula && 'la fecha de expedición de la cédula'].filter(Boolean);

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Certificado de aportes de ${mes}`}>
      <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1a7fe0]"><FileDown className="h-4 w-4" /> Certificado de aportes</h5>
      <p className="mt-1 text-[11px] text-slate-500">
        Se abre el portal de la planilla con los datos ya puestos (con el ayudante instalado).
        {operador === 'soi' && ' En ACH SOI, al descargar el PDF se sube solo a la carpeta de Drive de esta cuenta (o adjúntalo a mano si no).'}
        {operador && operador !== 'soi' && ' Descarga el PDF allá y adjúntalo con el botón de abajo: se sube a la carpeta de Drive de esta cuenta.'}
      </p>
      <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-slate-600">
        <div><dt className="inline text-slate-400">Cédula: </dt><dd className="inline font-semibold">{cedulaUsada || 'sin registrar'}</dd>{cedulaDeLaPlanilla && <span className="text-slate-400"> (según la planilla; no está en la ficha)</span>}</div>
        <div><dt className="inline text-slate-400">Período: </dt><dd className="inline font-semibold">{NOMBRES_MES[mesUsado - 1]} {anioUsado}</dd>{periodoDeLaPlanilla && <span className="text-slate-400"> (según la planilla)</span>}</div>
        <div><dt className="inline text-slate-400">EPS: </dt><dd className="inline font-semibold">{epsUsada || 'sin registrar'}</dd>{epsDeLaPlanilla && <span className="text-slate-400"> (según la planilla{eps ? '' : '; no está en la ficha'})</span>}</div>
        {operador === 'soi' && (epsUsada || epsCodigo) && (
          <div>
            <dt className="inline text-slate-400">EPS en ACH SOI: </dt>
            {epsEnSoi
              ? <><dd className="inline font-semibold">«{epsEnSoi}»</dd>{epsCodigo && <span className="text-slate-400"> (por el código {epsCodigo} de la planilla)</span>}</>
              : <dd className="inline font-semibold text-amber-700">{epsCodigo ? `el código ${epsCodigo} de la planilla no está en la lista de ACH SOI: elígela a mano allá` : 'no está en la lista de ACH SOI: elígela a mano allá'}</dd>}
          </div>
        )}
        {operador && <div><dt className="inline text-slate-400">Operador: </dt><dd className="inline font-semibold">{NOMBRE_OPERADOR[operador]}</dd><span className="text-slate-400">{detectado ? ' (según la planilla)' : ' (elegido a mano)'}</span></div>}
      </dl>

      {(epsFichaDistinta || cedulaFichaDistinta) && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-800" role="note">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            La ficha no coincide con la planilla:
            {epsFichaDistinta && <> la ficha dice EPS «{eps}» y la planilla se pagó a «{planilla?.eps}» (se usa la de la planilla).</>}
            {cedulaFichaDistinta && <> la cédula de la ficha es {cedulaFicha} y la de la planilla {planilla?.cedula} (se usa la de la ficha: si ACH SOI no encuentra el certificado, revisa cuál es la correcta).</>}
          </span>
        </p>
      )}
      {planilla === undefined && <p className="mt-2 text-[11px] text-slate-500">Revisando la planilla…</p>}
      {planilla === null && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-slate-500">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Sin planilla leída todavía: súbela y léela en Documentos para reconocer el operador solo, o elige a mano cuál es.
        </p>
      )}
      {planilla !== undefined && !detectado && !operador && (
        <div className="mt-2 text-[11px] text-amber-800">
          <p className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {planilla ? 'No se reconoció en qué portal se pagó la planilla.' : 'No hay planilla para reconocer el operador solo.'} Elige cuál es (queda guardado para esta cuenta):</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Operador de la planilla">
            {OPERADORES.map((op) => (
              <button key={op} type="button" onClick={() => elegir(op)} className={BOTON}>{NOMBRE_OPERADOR[op]}</button>
            ))}
          </div>
        </div>
      )}
      {operador && !cedulaUsada && planilla !== undefined && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-800" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Falta la cédula: regístrala en la pestaña Datos del contratista (o sube y lee la planilla, de donde se toma). Sin ella el portal abre vacío y el PDF no se puede subir.
        </p>
      )}
      {operador && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => abrir(operador)} disabled={!cedulaUsada} className={`${BOTON_PRINCIPAL} disabled:cursor-not-allowed disabled:opacity-50`}
            title={operador === 'soi' ? 'Abre ACH SOI con la cédula, la EPS y el período puestos. Al descargar el PDF, se sube solo a Drive.' : operador === 'aportesenlinea' ? 'Abre Aportes en Línea con los datos puestos; falta resolver el reCAPTCHA.' : 'Abre Asopagos con los datos puestos; falta resolver el captcha de imagen.'}>
            <ExternalLink className="h-3.5 w-3.5" /> Abrir {NOMBRE_OPERADOR[operador]}
          </button>
          <input ref={archivoRef} type="file" accept="application/pdf" className="hidden"
            onChange={(e) => { const archivo = e.target.files?.[0]; e.target.value = ''; if (archivo) void subirManual(operador, archivo); }} />
          <button type="button" onClick={() => archivoRef.current?.click()} disabled={subiendoManual} className={`${BOTON} disabled:cursor-not-allowed`}
            title="Si ya descargaste el PDF del certificado (a mano o porque el portal lo exige), adjúntalo aquí: se sube a la carpeta de Drive de esta cuenta.">
            {subiendoManual ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />} Adjuntar PDF descargado
          </button>
          {!detectado && (
            <button type="button" onClick={() => elegir(null)} className="text-[11px]! font-semibold! text-blue-700 hover:underline">Cambiar operador</button>
          )}
        </div>
      )}
      {operador && (ayudantes[operador] === 'falta' || ayudantes[operador] === 'viejo') && <InstalarAyudantes faltan={[operador]} actualizar={ayudantes[operador] === 'viejo'} />}
      {operador === 'aportesenlinea' && faltaParaAportes.length > 0 && (
        <p className="mt-1.5 text-[11px] text-amber-700">Para Aportes en Línea falta {faltaParaAportes.join(' y ')} en la ficha: esos campos hay que llenarlos a mano.</p>
      )}

      {esperando && !subido && !error && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-blue-700" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Esperando el PDF de ACH SOI: descárgalo allá y se sube solo. Deja esta pestaña abierta.
        </p>
      )}

      {subido && (
        <p className="mt-2 flex flex-wrap items-start gap-1.5 text-xs text-emerald-700" role="status">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Subido a Drive: «{subido.nombreArchivo}».
            {subido.enlace && (
              <a href={subido.enlace} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline">
                Verlo <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </span>
        </p>
      )}

      {error && (
        <p className="mt-2 flex flex-wrap items-start gap-1.5 text-xs text-rose-700" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            ACH SOI: {error.mensaje}
          </span>
        </p>
      )}
    </section>
  );
};
