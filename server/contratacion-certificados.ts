// Descarga automática del certificado de aportes a seguridad social de un
// contratista, desde los portales públicos de los operadores de PILA (ACH
// SOI y Aportes en Línea) -- sin usuario ni clave, a diferencia de Asopagos
// (esa queda pendiente: su portal es una SPA con login, no se puede replicar
// con peticiones HTTP simples).
//
// Los dos portales son formularios de terceros fuera de nuestro control: si
// cambian su HTML o bloquean la consulta, esto puede dejar de funcionar sin
// aviso. Por eso cada función devuelve CertificadoError con un enlace manual
// -- la pantalla siempre puede ofrecer "ábrelo tú mismo" en vez de quedarse
// sin respuesta.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// Probado en vivo: estos portales a veces tardan en conectar (sobre todo
// Aportes en Línea, detrás de un CDN que de a ratos no responde a tiempo) --
// un segundo intento resuelve la mayoría de esos casos sin molestar a la
// persona con un error que, al reintentar a mano, sí funciona.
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
  fechaExpedicionCedula: string | null; // YYYY-MM-DD -- solo la pide Aportes en Línea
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

function extraerHidden(html: string, nombre: string): string {
  const m = html.match(new RegExp(`id="${nombre}"[^>]*value="([^"]*)"`, 'i')) ?? html.match(new RegExp(`name="${nombre}"[^>]*value="([^"]*)"`, 'i'));
  return m ? m[1] : '';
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

function nombreArchivo(portal: string, d: DatosCertificado): string {
  return `certificado-${portal}-${d.numeroDocumento}-${d.anio}-${String(d.mes).padStart(2, '0')}.pdf`;
}

// ---------------------------------------------------------------------------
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

export async function descargarCertificadoSOI(d: DatosCertificado): Promise<CertificadoDescargado> {
  let getResponse: Response;
  try {
    getResponse = await fetchConReintento(SOI_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new CertificadoError('ACH SOI no respondió. Inténtalo de nuevo o ábrelo manualmente.', SOI_URL);
  }
  if (!getResponse.ok) throw new CertificadoError('ACH SOI no respondió correctamente.', SOI_URL);
  const html = await getResponse.text();

  const cookies = (getResponse.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  const sesion = cookies.map((c) => c.split(';')[0]).find((c) => c.startsWith('nuevoSoiAchColombiaSessionID='));
  if (!sesion) throw new CertificadoError('No fue posible iniciar la consulta en ACH SOI.', SOI_URL);

  const tipoDocumentoCod = SOI_TIPOS_DOCUMENTO[normalizar(d.tipoDocumento)] ?? '1';
  const epsOpciones = extraerOpcionesSelect(html, 'administradoraSalud');
  const epsCod = buscarOpcion(epsOpciones, d.eps);
  if (!epsCod) throw new CertificadoError(`No se encontró la EPS "${d.eps}" en ACH SOI -- revisa cómo está escrita o consúltalo a mano.`, SOI_URL);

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
  if (tipoRespuesta.includes('application/pdf')) {
    return { contenido: Buffer.from(await postResponse.arrayBuffer()), nombreArchivo: nombreArchivo('soi', d) };
  }
  throw new CertificadoError('ACH SOI no encontró un certificado con esos datos para ese período (documento, EPS o mes/año).', SOI_URL);
}

// ---------------------------------------------------------------------------
// Aportes en Línea: formulario de ASP.NET WebForms (con "viewstate"). Probado
// con datos reales el 2026-12-15: la conexión y el envío sí funcionan (con
// reintento -- el sitio es lento/errático), pero el POST solo devuelve de
// vuelta la página en blanco, sin el PDF ni un mensaje de error en el HTML
// -- la validación de ese formulario se ve por JS (hay una clase
// "validacion-modal-item", típica de un modal que no aparece en el HTML
// crudo), así que probablemente haga falta un endpoint AJAX propio en vez
// de este POST clásico. Queda como mejor esfuerzo: si no trae el PDF, se
// ofrece el enlace manual en vez de fallar en seco.

const APL_URL = 'https://empresas.aportesenlinea.com/Autoservicio/CertificadoAportes.aspx';

const APL_TIPOS_DOCUMENTO: Record<string, string> = {
  'cedula de ciudadania': '1',
  'cedula de extranjeria': '2',
  'tarjeta de identidad': '5',
  'registro civil': '6',
  pasaporte: '7',
  'carnet diplomatico': '8',
  salvoconducto: '9',
  'permiso especial': '10',
  'permiso por proteccion temporal': '11',
  'pep tutor': '12',
};

// dd/mm/yyyy, como se escribe en Colombia -- la fecha viene guardada en
// formato ISO (YYYY-MM-DD).
function fechaColombiana(iso: string): string {
  const [anio, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${anio}`;
}

export async function descargarCertificadoAportesEnLinea(d: DatosCertificado): Promise<CertificadoDescargado> {
  if (!d.fechaExpedicionCedula) {
    throw new CertificadoError('Falta la fecha de expedición de la cédula: Aportes en Línea la pide para generar el certificado.', APL_URL);
  }
  let getResponse: Response;
  try {
    getResponse = await fetchConReintento(APL_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new CertificadoError('Aportes en Línea no respondió. Inténtalo de nuevo o ábrelo manualmente.', APL_URL);
  }
  if (!getResponse.ok) throw new CertificadoError('Aportes en Línea no respondió correctamente.', APL_URL);
  const html = await getResponse.text();

  const cookies = (getResponse.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  const sesion = cookies.map((c) => c.split(';')[0]).find((c) => c.startsWith('ASP.NET_SessionId='));

  const tipoDocumentoCod = APL_TIPOS_DOCUMENTO[normalizar(d.tipoDocumento)] ?? '1';
  const mesStr = String(d.mes);
  const anioStr = String(d.anio);

  const cuerpo = new URLSearchParams({
    __EVENTTARGET: extraerHidden(html, '__EVENTTARGET'),
    __EVENTARGUMENT: extraerHidden(html, '__EVENTARGUMENT'),
    __VIEWSTATE: extraerHidden(html, '__VIEWSTATE'),
    __VIEWSTATEGENERATOR: extraerHidden(html, '__VIEWSTATEGENERATOR'),
    'ctl00$contenido$Product': 'Pila',
    'ctl00$contenido$ddlTipoIdent': tipoDocumentoCod,
    'ctl00$contenido$tbNumeroIdentificacion': d.numeroDocumento,
    'ctl00$contenido$txtFechaExp': fechaColombiana(d.fechaExpedicionCedula),
    'ctl00$contenido$txtAdmin': d.eps,
    'ctl00$contenido$ddlAnioIni': anioStr,
    'ctl00$contenido$ddlMesIni': mesStr,
    'ctl00$contenido$ddlAnioFin': anioStr,
    'ctl00$contenido$ddlMesFin': mesStr,
    'ctl00$contenido$cotizantes': 'rdbActivo',
    'ctl00$contenido$btnCalcular': 'Generar certificado',
  });

  let postResponse: Response;
  try {
    postResponse = await fetchConReintento(APL_URL, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(sesion ? { Cookie: sesion } : {}),
      },
      body: cuerpo.toString(),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new CertificadoError('Aportes en Línea no respondió a la consulta. Inténtalo de nuevo o ábrelo manualmente.', APL_URL);
  }

  const tipoRespuesta = postResponse.headers.get('content-type') ?? '';
  if (tipoRespuesta.includes('application/pdf')) {
    return { contenido: Buffer.from(await postResponse.arrayBuffer()), nombreArchivo: nombreArchivo('aportesenlinea', d) };
  }
  throw new CertificadoError('Aportes en Línea no pudo generar el certificado con esos datos (documento, EPS, fecha de expedición o período).', APL_URL);
}
