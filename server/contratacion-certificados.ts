import JSZip from 'jszip';
import { opcionSoiDeCodigo } from './contratacion-eps.js';

// Descarga automática del certificado de aportes a seguridad social de un
// contratista, desde ACH SOI -- el único de los tres operadores de PILA que
// se puede consultar sin intervención humana:
// - Asopagos exige usuario y clave (su portal es una SPA con login).
// - Aportes en Línea tiene reCAPTCHA en el formulario de "Generar
//   certificado" (confirmado el 2026-12-16 viendo el sitio real), así que
//   tampoco se puede automatizar desde un servidor.
// Para esos dos, la pantalla ofrece el enlace directo para hacerlo a mano
// (ver CertificadoAportes.tsx).
//
// ACH SOI es un formulario de terceros fuera de nuestro control: si cambia
// su HTML o bloquea la consulta, esto puede dejar de funcionar sin aviso.
// Por eso la función devuelve CertificadoError con un enlace manual -- la
// pantalla siempre puede ofrecer "ábrelo tú mismo" en vez de quedarse sin
// respuesta.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// Probado en vivo: el sitio a veces tarda en conectar -- un segundo intento
// resuelve la mayoría de esos casos sin molestar a la persona con un error
// que, al reintentar a mano, sí funciona.
async function fetchConReintento(url: string, init: RequestInit, intentos = 2): Promise<Response> {
  let ultimoError: unknown;
  for (let i = 0; i < intentos; i++) {
    try {
      return await fetch(url, init);
    } catch (error) {
      ultimoError = error;
    }
  }
  throw ultimoError;
}

export class CertificadoError extends Error {
  constructor(message: string, public enlaceManual: string) {
    super(message);
  }
}

export interface DatosCertificado {
  tipoDocumento: string; // por ahora siempre "Cédula de ciudadanía": casi todo el personal lo es
  numeroDocumento: string;
  eps: string;
  epsCodigo?: string | null; // el código de la administradora que trae la planilla ("ESSC07"): con él se busca primero
  mes: number; // 1-12
  anio: number;
}

export interface CertificadoDescargado {
  contenido: Buffer;
  nombreArchivo: string;
}

const normalizar = (texto: string) => texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

interface OpcionSelect { value: string; label: string }

function extraerOpcionesSelect(html: string, nombreSelect: string): OpcionSelect[] {
  const m = html.match(new RegExp(`<select[^>]*name="${nombreSelect}"[^>]*>([\\s\\S]*?)</select>`, 'i'));
  if (!m) return [];
  const opciones: OpcionSelect[] = [];
  const optRe = /<option[^>]*value="([^"]*)"[^>]*>([^<]*)</gi;
  let om: RegExpExecArray | null;
  while ((om = optRe.exec(m[1]))) opciones.push({ value: om[1], label: om[2].replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c))).trim() });
  return opciones;
}

// La más parecida: exacta primero, si no la que contenga (o esté contenida
// en) el texto buscado.
function buscarOpcion(opciones: OpcionSelect[], buscado: string): string | null {
  const norm = normalizar(buscado);
  if (!norm) return null;
  const exacta = opciones.find((o) => normalizar(o.label) === norm);
  if (exacta) return exacta.value;
  const parcial = opciones.find((o) => normalizar(o.label).includes(norm) || norm.includes(normalizar(o.label)));
  return parcial ? parcial.value : null;
}

// La opción cuyo texto empieza por ese código de administradora ("ESSC07 -
// SUBS ASOC. MUT. SER..."): el código identifica la EPS y su régimen sin
// depender de cómo esté escrito el nombre.
function buscarOpcionPorCodigo(opciones: OpcionSelect[], codigo: string | null | undefined): string | null {
  const buscado = (codigo ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (!buscado) return null;
  const opcion = opciones.find((o) => o.label.toUpperCase().match(/^([A-Z]{3,5}\d{1,3})\s*-/)?.[1] === buscado);
  if (opcion) return opcion.value;
  const conocida = codigo ? opcionSoiDeCodigo(codigo) : null; // las que SOI muestra sin código ("MUTUAL SER EPS-S")
  return conocida ? buscarOpcion(opciones, conocida) : null;
}

function nombreArchivo(d: DatosCertificado): string {
  return `certificado-soi-${d.numeroDocumento}-${d.anio}-${String(d.mes).padStart(2, '0')}.pdf`;
}

// ACH SOI: formulario clásico sin CAPTCHA (probado con datos reales el
// 2026-12-14). El botón "Descargar PDF" solo cambia la URL de envío del
// formulario (ver /soi/js/functions.js, función accionEnLinea) y lo envía:
// se puede replicar con una petición POST normal, sin navegador.

const SOI_URL = 'https://servicio.nuevosoi.com.co/soi/consultarplanillas.do';

const SOI_TIPOS_DOCUMENTO: Record<string, string> = {
  'cedula de ciudadania': '1',
  'carne diplomatico': '8',
  'cedula de extranjeria': '6',
  pasaporte: '5',
  'pep tutor': '11',
  'permiso especial permanencia': '9',
  'permiso por proteccion temporal': '10',
  'registro civil': '4',
  'salvo conducto': '7',
  'tarjeta de identidad': '3',
};

// Desde el 2026-12-16, ACH SOI responde siempre con una verificación de
// navegador de Radware ("Verifying your browser before proceeding...") que
// exige ejecutar JavaScript: una consulta desde el servidor no la pasa. Se
// reconoce para decirlo claro (antes se reportaba como "no fue posible
// iniciar la consulta") y la pantalla ofrece abrir ACH SOI en el navegador
// de la persona con los datos ya puestos (soi-certificado-autofill.user.js).
const esVerificacionAntiRobots = (html: string) => /radware page|verifying your browser|perfdrive|shieldsquare/i.test(html);

export const MENSAJE_BLOQUEO_SOI = 'Pide verificar el navegador (protección anti-robots), así que no deja consultar en automático. Usa «Abrir ACH SOI»: abre el sitio con los datos ya puestos y, al descargar el PDF, se sube solo a Drive.';

export async function descargarCertificadoSOI(d: DatosCertificado): Promise<CertificadoDescargado> {
  // El sitio tiene protección anti-robots (Reblaze/perfdrive): a veces, en vez
  // del formulario real, devuelve una página "cascarón" sin ningún campo
  // (sin el <select> de EPS). Si eso pasa, no hay consulta real que hacer --
  // se reintenta una vez y, si persiste, se avisa del bloqueo en vez de decir
  // (incorrectamente) que no existe el certificado.
  let html = '';
  let sesion: string | undefined;
  let epsOpciones: OpcionSelect[] = [];
  for (let intento = 0; intento < 2 && epsOpciones.length === 0; intento++) {
    let getResponse: Response;
    try {
      getResponse = await fetchConReintento(SOI_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    } catch {
      throw new CertificadoError('ACH SOI no respondió. Inténtalo de nuevo o ábrelo manualmente.', SOI_URL);
    }
    if (!getResponse.ok) throw new CertificadoError('ACH SOI no respondió correctamente.', SOI_URL);
    html = await getResponse.text();
    const cookies = (getResponse.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    sesion = cookies.map((c) => c.split(';')[0]).find((c) => c.startsWith('nuevoSoiAchColombiaSessionID='));
    epsOpciones = extraerOpcionesSelect(html, 'administradoraSalud');
  }
  // El bloqueo se revisa primero: con él tampoco llega la cookie de sesión.
  if (epsOpciones.length === 0 && esVerificacionAntiRobots(html)) throw new CertificadoError(MENSAJE_BLOQUEO_SOI, SOI_URL);
  if (epsOpciones.length === 0) {
    throw new CertificadoError('No mostró su formulario (puede ser su protección anti-robots). Inténtalo de nuevo en unos minutos o usa «Abrir ACH SOI».', SOI_URL);
  }
  if (!sesion) throw new CertificadoError('No fue posible iniciar la consulta en ACH SOI.', SOI_URL);

  const tipoDocumentoCod = SOI_TIPOS_DOCUMENTO[normalizar(d.tipoDocumento)] ?? '1';
  const epsCod = buscarOpcionPorCodigo(epsOpciones, d.epsCodigo) ?? buscarOpcion(epsOpciones, d.eps);
  if (!epsCod) throw new CertificadoError(`No se encontró la EPS "${[d.epsCodigo, d.eps].filter(Boolean).join(' - ')}" en ACH SOI -- revisa cómo está escrita o consúltalo a mano.`, SOI_URL);

  // El formulario es uno solo para las tres consultas de la página (Planillas,
  // ARL, Certificado): aunque se pida "descargarSoporte" (Certificado), el
  // servidor igual exige numeroDocumento/tipoDocumento del panel de
  // Planillas (error PRE-00235/PRE-00236 si quedan vacíos) -- se mandan con
  // los mismos datos de la persona.
  const cuerpo = new URLSearchParams({
    numeroDocumento: d.numeroDocumento,
    tipoDocumento: tipoDocumentoCod,
    numeroPlanilla: '',
    csrfPreventionSalt: 'null',
    numeroPlanillaSP: '',
    checkArlValor: '',
    numeroDocumentoCotizante: d.numeroDocumento,
    tipoDocumentoCotizante: tipoDocumentoCod,
    administradoraSalud: epsCod,
    periodoLiqSaludMes: String(d.mes),
    periodoLiqSaludAnnio: String(d.anio),
  });

  let postResponse: Response;
  try {
    postResponse = await fetchConReintento(`${SOI_URL}?descargarSoporte=descargarSoporte`, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: sesion },
      body: cuerpo.toString(),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new CertificadoError('ACH SOI no respondió a la consulta. Inténtalo de nuevo o ábrelo manualmente.', SOI_URL);
  }

  const tipoRespuesta = postResponse.headers.get('content-type') ?? '';
  const disposicion = postResponse.headers.get('content-disposition') ?? '';
  const buffer = Buffer.from(await postResponse.arrayBuffer());

  if (tipoRespuesta.includes('application/pdf')) {
    return { contenido: buffer, nombreArchivo: nombreArchivo(d) };
  }

  // Probado en vivo el 2026-12-15: el sitio a veces entrega el certificado
  // dentro de un .zip (Content-Disposition: ...CertificadoAportes...zip,
  // content-type application/octet-stream) en vez del PDF directo -- antes
  // de este cambio eso se reportaba (mal) como "no se encontró certificado".
  if (/\.zip"?\s*$/i.test(disposicion) || buffer.subarray(0, 2).toString('latin1') === 'PK') {
    try {
      const zip = await JSZip.loadAsync(buffer);
      const archivoPdf = Object.values(zip.files).find((f) => !f.dir && f.name.toLowerCase().endsWith('.pdf'));
      if (archivoPdf) {
        return { contenido: Buffer.from(await archivoPdf.async('nodebuffer')), nombreArchivo: nombreArchivo(d) };
      }
    } catch {
      // si el zip no se puede leer, cae al error genérico de abajo
    }
  }

  throw new CertificadoError('ACH SOI no encontró un certificado con esos datos para ese período (documento, EPS o mes/año).', SOI_URL);
}
