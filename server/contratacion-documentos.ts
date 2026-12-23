// Lectura de los documentos de Google Drive vinculados a una cuenta de cobro:
// listar la carpeta, sacar el texto de cada archivo (con el OCR de Google para
// PDF e imágenes) y descargar el archivo para verlo dentro de la app.
//
// Usa la cuenta de Google conectada en Fuentes Drive (la misma de los
// informes): el OCR de Google necesita crear una copia temporal convertida a
// Documento, y eso no lo permite el permiso de solo lectura de la sesión.

const API = 'https://www.googleapis.com/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const GOOGLE_DOC = 'application/vnd.google-apps.document';

export class DriveError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface ArchivoDrive {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
}

const CAMPOS = 'id,name,mimeType,size,modifiedTime,webViewLink,parents';
export const MAX_ARCHIVOS = 40;
export const MAX_TEXTO = 20000;
// Vercel corta las respuestas de más de 4,5 MB.
export const MAX_DESCARGA = 4 * 1024 * 1024;

async function drive(token: string, path: string, init: RequestInit = {}, intento = 0): Promise<Response> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
  });
  if (response.ok) return response;
  const payload = await response.json().catch(() => null);
  const reason = payload?.error?.errors?.[0]?.reason;
  const limite = response.status === 429 || (response.status === 403 && /rateLimitExceeded|userRateLimitExceeded/.test(String(reason)));
  if (limite && intento < 3) {
    await new Promise((resolve) => setTimeout(resolve, 600 * 2 ** intento));
    return drive(token, path, init, intento + 1);
  }
  throw new DriveError(response.status, payload?.error?.message || `Google Drive respondió ${response.status}.`);
}

// Carpeta, archivo, documento, hoja o enlace "open?id=".
export function idDeEnlaceDrive(raw: string): string | null {
  const url = raw.trim();
  const match = url.match(/^https:\/\/(?:drive|docs)\.google\.com\/(?:.*?\/)?(?:folders|d)\/([\w-]{10,})/)
    ?? url.match(/^https:\/\/(?:drive|docs)\.google\.com\/.*[?&]id=([\w-]{10,})/);
  return match?.[1] ?? null;
}

export async function metadatos(token: string, id: string): Promise<ArchivoDrive> {
  const response = await drive(token, `/files/${encodeURIComponent(id)}?fields=${CAMPOS}&supportsAllDrives=true`);
  return response.json();
}

export const esCarpeta = (archivo: { mimeType: string }) => archivo.mimeType === FOLDER;

// Los archivos de la carpeta y de sus subcarpetas (hasta 2 niveles), sin
// carpetas ni accesos directos, ordenados por nombre.
export async function listarArchivos(token: string, carpetaId: string, nivel = 0): Promise<ArchivoDrive[]> {
  const archivos: ArchivoDrive[] = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${carpetaId}' in parents and trashed = false`);
    const response = await drive(token, `/files?q=${q}&pageSize=200&orderBy=name&fields=nextPageToken,files(${CAMPOS})&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    const page = (await response.json()) as { files?: ArchivoDrive[]; nextPageToken?: string };
    for (const archivo of page.files ?? []) {
      if (archivos.length >= MAX_ARCHIVOS) return archivos;
      if (esCarpeta(archivo)) {
        if (nivel < 2) archivos.push(...(await listarArchivos(token, archivo.id, nivel + 1)).slice(0, MAX_ARCHIVOS - archivos.length));
      } else if (archivo.mimeType !== 'application/vnd.google-apps.shortcut') {
        archivos.push(archivo);
      }
    }
    pageToken = page.nextPageToken ?? '';
  } while (pageToken && archivos.length < MAX_ARCHIVOS);
  return archivos;
}

const EXPORTA_TEXTO: Record<string, string> = {
  [GOOGLE_DOC]: 'text/plain',
  'application/vnd.google-apps.presentation': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
};

// Lo que Google convierte a Documento: PDF e imágenes pasan por OCR.
const CONVIERTE = /^(application\/pdf|image\/(png|jpe?g|gif|bmp|webp|tiff)|application\/(msword|rtf|vnd\.oasis\.opendocument\.text|vnd\.openxmlformats-officedocument\.wordprocessingml\.document))$/;

export const sePuedeLeer = (mimeType: string) => mimeType in EXPORTA_TEXTO || mimeType.startsWith('text/') || CONVIERTE.test(mimeType);

export async function extraerTexto(token: string, archivo: ArchivoDrive): Promise<string> {
  const id = encodeURIComponent(archivo.id);
  let texto: string;
  if (archivo.mimeType in EXPORTA_TEXTO) {
    texto = await (await drive(token, `/files/${id}/export?mimeType=${encodeURIComponent(EXPORTA_TEXTO[archivo.mimeType])}`)).text();
  } else if (archivo.mimeType.startsWith('text/')) {
    texto = await (await drive(token, `/files/${id}?alt=media&supportsAllDrives=true`)).text();
  } else if (CONVIERTE.test(archivo.mimeType)) {
    // Copia temporal convertida a Documento de Google (aquí corre el OCR) en
    // la unidad de la cuenta conectada; se borra apenas se lee.
    const copia = (await (await drive(token, `/files/${id}/copy?ocrLanguage=es&supportsAllDrives=true&fields=id`, {
      method: 'POST',
      body: JSON.stringify({ name: `[OCR temporal] ${archivo.name}`, mimeType: GOOGLE_DOC, parents: ['root'] }),
    })).json()) as { id: string };
    try {
      texto = await (await drive(token, `/files/${encodeURIComponent(copia.id)}/export?mimeType=text%2Fplain`)).text();
    } finally {
      await drive(token, `/files/${encodeURIComponent(copia.id)}?supportsAllDrives=true`, { method: 'DELETE' }).catch((error) => {
        console.error('No se pudo borrar la copia temporal del OCR', copia.id, error);
      });
    }
  } else {
    throw new DriveError(415, 'Este formato no se puede leer. Súbelo como PDF o imagen.');
  }
  return texto.replace(/^\uFEFF/, '').replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXTO);
}

// Sube un PDF a la carpeta de la cuenta. Si ya hay uno con el mismo nombre
// (el certificado de ese mes, pedido otra vez), le reemplaza el contenido en
// vez de dejar dos copias.
export async function guardarEnCarpeta(token: string, carpetaId: string, nombre: string, contenido: Buffer): Promise<{ id: string; webViewLink: string | null; reemplazado: boolean }> {
  const q = encodeURIComponent(`'${carpetaId}' in parents and name = '${nombre.replace(/['\\]/g, '\\$&')}' and trashed = false`);
  const existentes = (await (await drive(token, `/files?q=${q}&pageSize=1&fields=files(id,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`)).json()) as { files?: { id: string; webViewLink?: string }[] };
  const previo = existentes.files?.[0];
  const subida = previo
    ? await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(previo.id)}?uploadType=media&supportsAllDrives=true&fields=id,webViewLink`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/pdf' }, body: new Uint8Array(contenido),
    })
    : await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/related; boundary=certificadobndry' },
      body: Buffer.concat([
        Buffer.from(`--certificadobndry\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nombre, parents: [carpetaId] })}\r\n--certificadobndry\r\nContent-Type: application/pdf\r\n\r\n`),
        contenido,
        Buffer.from('\r\n--certificadobndry--'),
      ]),
    });
  const payload = await subida.json().catch(() => null);
  if (!subida.ok) throw new DriveError(subida.status, payload?.error?.message || `Google Drive respondió ${subida.status} al subir el archivo.`);
  return { id: payload.id, webViewLink: payload.webViewLink ?? previo?.webViewLink ?? null, reemplazado: Boolean(previo) };
}

// Solo se sirven formatos que el navegador muestra sin ejecutar nada: PDF e
// imágenes. Los documentos de Google se exportan a PDF.
const SE_MUESTRA = /^(application\/pdf|image\/(png|jpeg|gif|webp|bmp))$/;

export const sePuedeVer = (mimeType: string) => mimeType in EXPORTA_TEXTO || SE_MUESTRA.test(mimeType);

export async function descargarParaVer(token: string, archivo: ArchivoDrive): Promise<{ tipo: string; contenido: Buffer }> {
  const id = encodeURIComponent(archivo.id);
  let response: Response;
  let tipo = archivo.mimeType;
  if (archivo.mimeType in EXPORTA_TEXTO) {
    response = await drive(token, `/files/${id}/export?mimeType=application%2Fpdf`);
    tipo = 'application/pdf';
  } else if (SE_MUESTRA.test(archivo.mimeType)) {
    if (Number(archivo.size ?? 0) > MAX_DESCARGA) throw new DriveError(413, 'El archivo pesa más de 4 MB y no se puede mostrar aquí. Ábrelo en Drive.');
    response = await drive(token, `/files/${id}?alt=media&supportsAllDrives=true`);
  } else {
    throw new DriveError(415, 'Este formato no se puede mostrar aquí. Ábrelo en Drive.');
  }
  const contenido = Buffer.from(await response.arrayBuffer());
  if (contenido.length > MAX_DESCARGA) throw new DriveError(413, 'El archivo pesa más de 4 MB y no se puede mostrar aquí. Ábrelo en Drive.');
  return { tipo, contenido };
}

// Mensaje para la persona cuando Google no deja leer un archivo.
export function mensajeDeLectura(error: unknown): string {
  if (error instanceof DriveError && (error.status === 413 || error.status === 415)) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  if (/too large|exceeds|size/i.test(message)) return 'Google no pudo leerlo: el archivo es muy pesado para el OCR.';
  if (/permission|not found|insufficient/i.test(message)) return 'La cuenta conectada de Google no tiene acceso a este archivo.';
  return `Google no pudo leerlo (${message.slice(0, 160)}).`;
}
