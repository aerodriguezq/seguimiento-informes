import { getGoogleOAuthClient } from './google-oauth.js';

export type DriveFile = { id: string; name: string; mimeType: string };

// Acepta tanto un link completo de carpeta de Drive como un id pelado.
export function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

// Centraliza lo que antes estaba copiado literal en reports.ts, catalogs.ts,
// alerts/index.ts, projects/index.ts y drive-copy-direct.ts (como
// getMostRecentAccessToken) -- no depende de la cookie de sesión del
// navegador (los barridos por cron no tienen ninguna), usa la cuenta de
// Google COMPARTIDA más reciente (es_compartida, la que conecta un admin
// desde Fuentes Drive -- ver migración 078). catalogs.ts y projects/index.ts tenían su
// propia copia manual (sin el manejo de invalid_grant de getDriveAccessToken
// de abajo), así que además de deduplicar, esto unifica el mensaje de error
// cuando la conexión ya no es válida.
export async function getConnectedAccessToken(sql: SqlClient): Promise<string | null> {
  const session = (await sql`
    SELECT token_json FROM google_drive_sessions
    WHERE expires_at > NOW() AND es_compartida = TRUE ORDER BY created_at DESC LIMIT 1
  `) as any[];
  if (!session[0]) return null;
  return getDriveAccessToken(session[0].token_json);
}

export async function getDriveAccessToken(tokenJson: string) {
  const client = await getGoogleOAuthClient();
  client.setCredentials(JSON.parse(tokenJson));
  try {
    const token = await client.getAccessToken();
    if (!token.token) throw new Error('La sesión de Google Drive expiró.');
    return token.token;
  } catch (error) {
    // invalid_grant es el error estándar de OAuth cuando el refresh token ya
    // no sirve -- se revocó el acceso, se cambió la contraseña de esa
    // cuenta, o Google lo invalidó por inactividad. No hay nada que
    // reintentar: hay que reconectar la cuenta desde Fuentes Drive.
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('invalid_grant')) {
      throw new Error('La conexión con esa cuenta de Google ya no es válida (se revocó el acceso o cambió la contraseña). Vuelve a conectarla desde Fuentes Drive.');
    }
    throw error;
  }
}

const MAX_RATE_LIMIT_RETRIES = 6;

function isRateLimitError(status: number, payload: unknown): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  const reason = (payload as { error?: { errors?: Array<{ reason?: string }> } })?.error?.errors?.[0]?.reason;
  return reason === 'userRateLimitExceeded' || reason === 'rateLimitExceeded' || reason === 'quotaExceeded';
}

async function driveRequest<T>(accessToken: string, path: string, options: RequestInit = {}, attempt = 0): Promise<T> {
  const response = await fetch(`https://www.googleapis.com/drive/v3${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (isRateLimitError(response.status, payload) && attempt < MAX_RATE_LIMIT_RETRIES) {
      const backoffMs = Math.min(16000, 500 * 2 ** attempt) + Math.floor(Math.random() * 300);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      return driveRequest<T>(accessToken, path, options, attempt + 1);
    }
    throw new Error(payload?.error?.message || `Google Drive respondió ${response.status}.`);
  }
  return payload as T;
}

export async function listDriveChildren(accessToken: string, folderId: string) {
  const files: DriveFile[] = [];
  let pageToken = '';
  do {
    const query = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const page = await driveRequest<{ files: DriveFile[]; nextPageToken?: string }>(
      accessToken,
      `/files?q=${query}&pageSize=1000&fields=nextPageToken,files(id,name,mimeType)&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
    );
    files.push(...(page.files ?? []));
    pageToken = page.nextPageToken ?? '';
  } while (pageToken);
  return files;
}

// Busca una subcarpeta por nombre dentro de parentId; la crea si no existe
// todavía (idempotente, para no duplicar la carpeta de un radicado si se
// vuelve a subir un documento después).
export async function ensureDriveFolder(accessToken: string, parentId: string, name: string): Promise<DriveFile> {
  const children = await listDriveChildren(accessToken, parentId);
  const existing = children.find((f) => f.name === name && f.mimeType === 'application/vnd.google-apps.folder');
  if (existing) return existing;
  return driveRequest<DriveFile>(accessToken, '/files?supportsAllDrives=true', {
    method: 'POST',
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }),
  });
}

// Sube un archivo (contenido en base64) a una carpeta de Drive vía upload
// multipart — la API de Drive no tiene un endpoint JSON simple para esto.
export async function uploadDriveFile(
  accessToken: string,
  folderId: string,
  fileName: string,
  mimeType: string,
  contentBase64: string,
): Promise<{ id: string; webViewLink: string | null }> {
  const boundary = `drvbndry${Math.random().toString(16).slice(2)}`;
  const metadata = JSON.stringify({ name: fileName, parents: [folderId] });
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: ${mimeType}\r\nContent-Transfer-Encoding: base64\r\n\r\n${contentBase64}\r\n` +
    `--${boundary}--`;
  const response = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.error?.message || `Google Drive respondió ${response.status} al subir el archivo.`);
  }
  return payload as { id: string; webViewLink: string | null };
}

type SqlClient = ReturnType<typeof import('@neondatabase/serverless').neon>;

// Forma única para el informe descargable (copia o validación, completo o
// detenido a mitad de camino) -- mismos nombres de campo que ya usa el log
// en vivo (relativePath/isFolder), para no tener dos formas distintas de
// describir lo mismo según de dónde venga el dato.
export type DriveCopyLogEntry = {
  relativePath: string;
  name: string;
  isFolder: boolean;
  mimeType: string;
  status: string;
  errorMessage?: string | null;
};

export type DriveCopySummary = { copiedFiles: number; skippedFiles: number; createdFolders: number; reusedFolders: number; errors: number };

export function emptyDriveCopySummary(): DriveCopySummary {
  return { copiedFiles: 0, skippedFiles: 0, createdFolders: 0, reusedFolders: 0, errors: 0 };
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

// Trae metadatos de un solo archivo/carpeta de origen -- se usa una vez,
// para sembrar la fila raíz del job antes de arrancar a copiar.
export async function getDriveFileMeta(accessToken: string, fileId: string): Promise<DriveFile> {
  return driveRequest<DriveFile>(accessToken, `/files/${fileId}?fields=id,name,mimeType&supportsAllDrives=true`);
}

// Descarga el contenido binario de un archivo (p.ej. un .xlsx subido tal
// cual a Drive, sin convertir a Hoja de Google) -- driveRequest no sirve
// acá porque siempre intenta parsear JSON, y esto es un blob.
export async function downloadDriveFileBuffer(accessToken: string, fileId: string): Promise<Buffer> {
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error?.message || `Google Drive respondió ${response.status} al descargar el archivo.`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

// Siembra la fila raíz (sin padre) de la que arranca todo el copiado.
export async function seedDriveCopyRoot(sql: SqlClient, jobId: string, accessToken: string, sourceRootId: string): Promise<void> {
  const source = await getDriveFileMeta(accessToken, sourceRootId);
  const isFolder = source.mimeType === FOLDER_MIME;
  await sql`
    INSERT INTO drive_copy_items (job_id, source_id, parent_item_id, is_folder, name, mime_type, relative_path)
    VALUES (${jobId}, ${sourceRootId}, NULL, ${isFolder}, ${source.name}, ${source.mimeType}, ${source.name})
  `;
}

// El listado de hijos de una carpeta DESTINO (para saber qué ya existe ahí)
// se pedía a Drive cada vez que una invocación nueva volvía a tocar esa
// misma carpeta -- cada sondeo del navegador, o cada corrida del barrido
// por cron, es una invocación nueva sin memoria de la anterior. Ahora, una
// vez que se lista una carpeta destino, esa respuesta queda guardada en la
// fila que le corresponde (la raíz en drive_copy_jobs, cualquier otra en su
// propia fila de drive_copy_items) y las invocaciones siguientes del MISMO
// job la reusan en vez de volver a pedírsela a Drive. Esto asume que nadie
// más le está agregando archivos a mano a esa carpeta destino a mitad de la
// copia -- si eso pasa, esos archivos nuevos no se detectan como "ya
// existen" hasta la próxima copia/validación.
function createDestChildrenResolver(sql: SqlClient, jobId: string, accessToken: string) {
  const memo = new Map<string, DriveFile[]>();
  return async (destFolderId: string, parentItemId: number | string | null): Promise<DriveFile[]> => {
    const memoized = memo.get(destFolderId);
    if (memoized) return memoized;

    if (parentItemId === null) {
      const [row] = (await sql`SELECT dest_root_children AS children FROM drive_copy_jobs WHERE job_id = ${jobId}`) as any[];
      if (row?.children) {
        memo.set(destFolderId, row.children);
        return row.children;
      }
    } else {
      const [row] = (await sql`SELECT dest_children AS children FROM drive_copy_items WHERE item_id = ${parentItemId}`) as any[];
      if (row?.children) {
        memo.set(destFolderId, row.children);
        return row.children;
      }
    }

    const children = await listDriveChildren(accessToken, destFolderId);
    memo.set(destFolderId, children);
    if (parentItemId === null) {
      await sql`UPDATE drive_copy_jobs SET dest_root_children = ${JSON.stringify(children)}::jsonb WHERE job_id = ${jobId}`;
    } else {
      await sql`UPDATE drive_copy_items SET dest_children = ${JSON.stringify(children)}::jsonb WHERE item_id = ${parentItemId}`;
    }
    return children;
  };
}

// Antes cada item del lote se procesaba uno por uno, esperando a que Drive
// respondiera antes de mandar el siguiente -- con cientos/miles de archivos
// la copia se volvía lentísima aunque el límite real de la API de Drive (muy
// por encima de esto) tuviera de sobra margen para varias peticiones a la
// vez. `runPool` corre hasta `limit` llamadas a Drive en simultáneo por
// lote, revisando `shouldStop` antes de tomar cada item nuevo (nunca
// interrumpe uno que ya está en vuelo) para dejar de tomar trabajo nuevo
// apenas se cumple el plazo o se cancela, sin perder lo que ya se mandó.
async function runPool<T>(items: T[], limit: number, shouldStop: () => boolean, fn: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const workerCount = Math.min(limit, items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (index < items.length) {
      if (shouldStop()) return;
      const current = items[index++];
      await fn(current);
    }
  });
  await Promise.all(workers);
}

// Si dos hijos del mismo lote comparten carpeta destino + nombre + tipo
// (Drive sí permite nombres duplicados dentro de una misma carpeta de
// origen), sin esto ambos verían "no existe todavía" al mismo tiempo y
// crearían dos carpetas/archivos en destino en vez de reusar uno. Encadena
// el chequeo+creación de la misma llave para que el segundo espere el
// resultado del primero -- llaves distintas (la inmensa mayoría) se quedan
// corriendo en paralelo sin tocarse.
function createKeyedLock() {
  const tails = new Map<string, Promise<unknown>>();
  return function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prior = (tails.get(key) ?? Promise.resolve()).catch(() => {});
    const run = prior.then(fn);
    tails.set(key, run);
    return run;
  };
}

const COPY_CONCURRENCY = 6;
const VALIDATE_CONCURRENCY = 8;
const SCAN_CONCURRENCY = 10;
const SCAN_BATCH_SELECT_SIZE = 40;

// Mapea TODO el árbol de origen antes de copiar o validar nada -- así el
// total que ve la persona es el real desde el primer momento, en vez de ir
// creciendo a medida que la copia descubre más carpetas sobre la marcha
// (antes pasaba, y el "1676 de 7034" de golpe pasaba a "1976 de 7931":
// mismo trabajo hecho, pero el total se movía y parecía que algo andaba
// mal). Solo lee -- nunca toca destino ni copia nada, solo lista hijos de
// origen y los encola como filas "pending" listas para cuando empiece la
// copia/validación real. Reanudable igual que las otras pasadas: retoma por
// las carpetas que todavía no tengan `scanned = TRUE`.
export async function scanSourceItemsBatch(
  sql: SqlClient,
  accessToken: string,
  jobId: string,
  deadline: number,
  isCancelled: () => boolean = () => false,
): Promise<{ done: boolean; cancelled: boolean }> {
  while (true) {
    if (isCancelled()) return { done: false, cancelled: true };
    if (Date.now() > deadline) return { done: false, cancelled: false };

    const folders = (await sql`
      SELECT item_id AS id, source_id AS "sourceId", relative_path AS "relativePath"
      FROM drive_copy_items
      WHERE job_id = ${jobId} AND is_folder = TRUE AND scanned = FALSE
      ORDER BY item_id ASC
      LIMIT ${SCAN_BATCH_SELECT_SIZE}
    `) as any[];

    if (folders.length === 0) return { done: true, cancelled: false };

    let stopped = false;
    let stoppedByCancel = false;

    await runPool(folders, SCAN_CONCURRENCY, () => stopped, async (folder) => {
      try {
        const sourceChildren = await listDriveChildren(accessToken, folder.sourceId);
        if (sourceChildren.length > 0) {
          const rows = sourceChildren.map((child) => ({
            source_id: child.id,
            parent_item_id: folder.id,
            is_folder: child.mimeType === FOLDER_MIME,
            name: child.name,
            mime_type: child.mimeType,
            relative_path: `${folder.relativePath}/${child.name}`,
          }));
          await sql`
            INSERT INTO drive_copy_items (job_id, source_id, parent_item_id, is_folder, name, mime_type, relative_path)
            SELECT ${jobId}, r.source_id, r.parent_item_id, r.is_folder, r.name, r.mime_type, r.relative_path
            FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
              AS r(source_id text, parent_item_id bigint, is_folder boolean, name text, mime_type text, relative_path text)
          `;
        }
        await sql`UPDATE drive_copy_items SET scanned = TRUE, updated_at = NOW() WHERE item_id = ${folder.id}`;
      } catch (error) {
        // No se puede dejar una carpeta sin marcar -- quedaría reintentándose
        // para siempre y el mapeo nunca terminaría de completar. Se marca
        // "scanned" igual (con lo que sí se alcanzó a ver) y queda constancia
        // del error en error_message; la copia/validación real, cuando le
        // llegue el turno, va a volver a intentar listar sus hijos y ahí sí
        // puede fallar visiblemente si el problema persiste.
        const errorMessage = error instanceof Error ? error.message : String(error);
        await sql`UPDATE drive_copy_items SET scanned = TRUE, error_message = ${`No se pudo mapear: ${errorMessage}`}, updated_at = NOW() WHERE item_id = ${folder.id}`;
      }

      if (isCancelled()) {
        stopped = true;
        stoppedByCancel = true;
      } else if (Date.now() > deadline) {
        stopped = true;
      }
    });

    if (stoppedByCancel) return { done: false, cancelled: true };
    if (stopped) return { done: false, cancelled: false };
  }
}

const COPY_BATCH_SELECT_SIZE = 25;

export type DriveCopyRecentItem = { name: string; relativePath: string; isFolder: boolean; status: 'copied' | 'skipped' | 'error'; errorMessage?: string };

// Copia: para cuando ya se mapeó todo de antemano (fase "scanning" antes de
// esta), lo normal es que cada carpeta ya llegue con sus hijos conocidos
// (`scanned = TRUE`) y este paso no tenga que descubrir nada -- el bloque de
// descubrimiento de abajo queda solo como red de seguridad (ej. si algo se
// saltó el mapeo). Toma filas "pending" cuyo padre ya se resolvió en
// destino (o que son la raíz), las procesa, y repite hasta vaciar lo
// disponible o toparse con
// `deadline`/cancelación. Si algo se rompe a mitad de camino, lo único que
// se pierde es el lote en curso -- la siguiente invocación retoma
// consultando qué filas siguen "pending", sin reconstruir ni reenviar nada.
export async function copyDriveItemsBatch(
  sql: SqlClient,
  accessToken: string,
  jobId: string,
  destinationRootId: string,
  summary: DriveCopySummary,
  deadline: number,
  isCancelled: () => boolean = () => false,
): Promise<{ summary: DriveCopySummary; done: boolean; cancelled: boolean; recentItems: DriveCopyRecentItem[] }> {
  const getDestChildren = createDestChildrenResolver(sql, jobId, accessToken);

  // Los items que esta invocación procesó -- el llamador los agrega a un
  // log en vivo que se ve crecer en pantalla a medida que corre, en vez de
  // solo un contador que avanza sin explicar qué está copiando.
  const recentItems: DriveCopyRecentItem[] = [];

  while (true) {
    if (isCancelled()) return { summary, done: false, cancelled: true, recentItems };
    if (Date.now() > deadline) return { summary, done: false, cancelled: false, recentItems };

    const items = (await sql`
      SELECT ci.item_id AS id, ci.source_id AS "sourceId", ci.parent_item_id AS "parentItemId",
        ci.is_folder AS "isFolder", ci.name, ci.mime_type AS "mimeType", ci.relative_path AS "relativePath",
        ci.scanned AS "scanned", parent.dest_id AS "parentDestId"
      FROM drive_copy_items ci
      LEFT JOIN drive_copy_items parent ON parent.item_id = ci.parent_item_id
      WHERE ci.job_id = ${jobId} AND ci.status = 'pending'
        AND (ci.parent_item_id IS NULL OR parent.status = 'copied')
      ORDER BY ci.is_folder DESC, ci.item_id ASC
      LIMIT ${COPY_BATCH_SELECT_SIZE}
    `) as any[];

    if (items.length === 0) {
      // Si no quedan filas "pending" en absoluto, terminamos de verdad. Si
      // quedan pero ninguna es elegible, es porque su carpeta padre falló
      // (quedó en 'error') y jamás van a quedar "listas" -- se marcan como
      // bloqueadas en vez de girar en vacío para siempre.
      const [{ pendingCount }] = (await sql`
        SELECT COUNT(*) AS "pendingCount" FROM drive_copy_items WHERE job_id = ${jobId} AND status = 'pending'
      `) as any[];
      if (Number(pendingCount) > 0) {
        const blocked = (await sql`
          UPDATE drive_copy_items SET status = 'error', error_message = 'La carpeta superior no se pudo copiar.', updated_at = NOW()
          WHERE job_id = ${jobId} AND status = 'pending'
          RETURNING item_id, name, relative_path AS "relativePath", is_folder AS "isFolder"
        `) as any[];
        summary.errors += blocked.length;
        for (const row of blocked) {
          recentItems.push({ name: row.name, relativePath: row.relativePath, isFolder: !!row.isFolder, status: 'error', errorMessage: 'La carpeta superior no se pudo copiar.' });
        }
      }
      return { summary, done: true, cancelled: false, recentItems };
    }

    const withLock = createKeyedLock();
    let stopped = false;
    let stoppedByCancel = false;

    await runPool(items, COPY_CONCURRENCY, () => stopped, async (item) => {
      const destParentId: string = item.parentItemId === null ? destinationRootId : item.parentDestId;
      try {
        if (item.isFolder) {
          const lockKey = `${destParentId}:d:${item.name}`;
          const { folder: destFolder, reused } = await withLock(lockKey, async () => {
            const siblings = await getDestChildren(destParentId, item.parentItemId);
            const existing = siblings.find((f) => f.name === item.name && f.mimeType === FOLDER_MIME);
            if (existing) return { folder: existing, reused: true };
            const created = await driveRequest<DriveFile>(accessToken, '/files?supportsAllDrives=true', {
              method: 'POST',
              body: JSON.stringify({ name: item.name, mimeType: FOLDER_MIME, parents: [destParentId] }),
            });
            return { folder: created, reused: false };
          });
          if (reused) summary.reusedFolders++;
          else summary.createdFolders++;
          await sql`UPDATE drive_copy_items SET status = 'copied', dest_id = ${destFolder.id}, scanned = TRUE, updated_at = NOW() WHERE item_id = ${item.id}`;
          recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: true, status: 'copied' });

          // Si la fase de mapeo (scanSourceItemsBatch, antes de empezar a
          // copiar) ya vio esta carpeta, sus hijos YA están encolados -- no
          // hay que volver a listarlos. Este bloque solo corre como red de
          // seguridad para una carpeta que por lo que sea llegó sin mapear.
          // Va en su propio try/catch: si falla, la carpeta YA quedó
          // copiada (no hay que deshacer eso) -- solo se deja constancia de
          // que no se pudo ver su contenido, sin tocar el estado 'copied'.
          if (!item.scanned) {
            try {
              const sourceChildren = await listDriveChildren(accessToken, item.sourceId);
              if (sourceChildren.length > 0) {
                // Una sola ida y vuelta a la base para todos los hijos de esta
                // carpeta -- antes era un INSERT por hijo, y una carpeta con
                // cientos de archivos directos por sí sola podía agotar el
                // tiempo de la invocación antes de terminar de encolarlos.
                const rows = sourceChildren.map((child) => ({
                  source_id: child.id,
                  parent_item_id: item.id,
                  is_folder: child.mimeType === FOLDER_MIME,
                  name: child.name,
                  mime_type: child.mimeType,
                  relative_path: `${item.relativePath}/${child.name}`,
                }));
                await sql`
                  INSERT INTO drive_copy_items (job_id, source_id, parent_item_id, is_folder, name, mime_type, relative_path)
                  SELECT ${jobId}, r.source_id, r.parent_item_id, r.is_folder, r.name, r.mime_type, r.relative_path
                  FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
                    AS r(source_id text, parent_item_id bigint, is_folder boolean, name text, mime_type text, relative_path text)
                `;
              }
            } catch (discoveryError) {
              const errorMessage = discoveryError instanceof Error ? discoveryError.message : String(discoveryError);
              summary.errors++;
              await sql`
                INSERT INTO drive_copy_items (job_id, source_id, parent_item_id, is_folder, name, mime_type, relative_path, status, error_message, scanned)
                VALUES (${jobId}, ${item.sourceId}, ${item.parentItemId}, true, ${item.name}, ${item.mimeType}, ${item.relativePath}, 'error', ${`No se pudo listar su contenido: ${errorMessage}`}, true)
              `;
              recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: true, status: 'error', errorMessage: `No se pudo listar su contenido: ${errorMessage}` });
            }
          }
        } else {
          const lockKey = `${destParentId}:f:${item.name}:${item.mimeType}`;
          const { file, reused } = await withLock(lockKey, async () => {
            const siblings = await getDestChildren(destParentId, item.parentItemId);
            const existing = siblings.find((f) => f.name === item.name && f.mimeType === item.mimeType);
            if (existing) return { file: existing, reused: true };
            const copied = await driveRequest<DriveFile>(accessToken, `/files/${item.sourceId}/copy?supportsAllDrives=true`, {
              method: 'POST',
              body: JSON.stringify({ name: item.name, parents: [destParentId] }),
            });
            return { file: copied, reused: false };
          });
          if (reused) {
            summary.skippedFiles++;
            await sql`UPDATE drive_copy_items SET status = 'skipped', dest_id = ${file.id}, updated_at = NOW() WHERE item_id = ${item.id}`;
            recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: false, status: 'skipped' });
          } else {
            summary.copiedFiles++;
            await sql`UPDATE drive_copy_items SET status = 'copied', dest_id = ${file.id}, updated_at = NOW() WHERE item_id = ${item.id}`;
            recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: false, status: 'copied' });
          }
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        summary.errors++;
        await sql`
          UPDATE drive_copy_items SET status = 'error', error_message = ${errorMessage}, updated_at = NOW()
          WHERE item_id = ${item.id}
        `;
        recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: !!item.isFolder, status: 'error', errorMessage });
      }

      if (isCancelled()) {
        stopped = true;
        stoppedByCancel = true;
      } else if (Date.now() > deadline) {
        stopped = true;
      }
    });

    if (stoppedByCancel) return { summary, done: false, cancelled: true, recentItems };
    if (stopped) return { summary, done: false, cancelled: false, recentItems };
  }
}

// Descubre y encola los hijos de ORIGEN de una carpeta -- compartido entre
// copia real y validación: en ambas hace falta ver qué hay adentro, la
// única diferencia es si después se escribe algo en destino o no.
async function discoverSourceChildren(
  sql: SqlClient,
  accessToken: string,
  jobId: string,
  item: { id: number; sourceId: string; relativePath: string },
): Promise<void> {
  const sourceChildren = await listDriveChildren(accessToken, item.sourceId);
  if (sourceChildren.length > 0) {
    const rows = sourceChildren.map((child) => ({
      source_id: child.id,
      parent_item_id: item.id,
      is_folder: child.mimeType === FOLDER_MIME,
      name: child.name,
      mime_type: child.mimeType,
      relative_path: `${item.relativePath}/${child.name}`,
    }));
    await sql`
      INSERT INTO drive_copy_items (job_id, source_id, parent_item_id, is_folder, name, mime_type, relative_path)
      SELECT ${jobId}, r.source_id, r.parent_item_id, r.is_folder, r.name, r.mime_type, r.relative_path
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        AS r(source_id text, parent_item_id bigint, is_folder boolean, name text, mime_type text, relative_path text)
    `;
  }
  await sql`UPDATE drive_copy_items SET scanned = TRUE, updated_at = NOW() WHERE item_id = ${item.id}`;
}

export type DriveValidateSummary = { missingFiles: number; missingFolders: number; existingFiles: number; existingFolders: number; errors: number };

export function emptyDriveValidateSummary(): DriveValidateSummary {
  return { missingFiles: 0, missingFolders: 0, existingFiles: 0, existingFolders: 0, errors: 0 };
}

export type DriveValidateRecentItem = { name: string; relativePath: string; isFolder: boolean; status: 'missing' | 'exists' | 'error'; errorMessage?: string };

const VALIDATE_BATCH_SELECT_SIZE = 25;

// Recorrido de solo lectura: nunca crea ni copia nada en destino, solo
// compara contra lo que ya hay y clasifica cada archivo/carpeta de origen
// como "exists" (ya está) o "missing" (falta por copiar). Si una carpeta
// falta, todo lo de adentro también falta por definición -- se marca en
// cascada sin gastar una consulta a Drive por cada hijo (no hay una carpeta
// real en destino de la que listar contenido).
export async function validateDriveItemsBatch(
  sql: SqlClient,
  accessToken: string,
  jobId: string,
  destinationRootId: string,
  summary: DriveValidateSummary,
  deadline: number,
  isCancelled: () => boolean = () => false,
): Promise<{ summary: DriveValidateSummary; done: boolean; cancelled: boolean; recentItems: DriveValidateRecentItem[] }> {
  const getDestChildren = createDestChildrenResolver(sql, jobId, accessToken);

  const recentItems: DriveValidateRecentItem[] = [];

  while (true) {
    if (isCancelled()) return { summary, done: false, cancelled: true, recentItems };
    if (Date.now() > deadline) return { summary, done: false, cancelled: false, recentItems };

    const items = (await sql`
      SELECT ci.item_id AS id, ci.source_id AS "sourceId", ci.parent_item_id AS "parentItemId",
        ci.is_folder AS "isFolder", ci.name, ci.mime_type AS "mimeType", ci.relative_path AS "relativePath",
        ci.scanned AS "scanned", parent.dest_id AS "parentDestId", parent.status AS "parentStatus"
      FROM drive_copy_items ci
      LEFT JOIN drive_copy_items parent ON parent.item_id = ci.parent_item_id
      WHERE ci.job_id = ${jobId} AND ci.status = 'pending'
        AND (ci.parent_item_id IS NULL OR parent.status IN ('exists', 'missing'))
      ORDER BY ci.is_folder DESC, ci.item_id ASC
      LIMIT ${VALIDATE_BATCH_SELECT_SIZE}
    `) as any[];

    if (items.length === 0) {
      const [{ pendingCount }] = (await sql`
        SELECT COUNT(*) AS "pendingCount" FROM drive_copy_items WHERE job_id = ${jobId} AND status = 'pending'
      `) as any[];
      if (Number(pendingCount) > 0) {
        const blocked = (await sql`
          UPDATE drive_copy_items SET status = 'error', error_message = 'No se pudo validar la carpeta superior.', updated_at = NOW()
          WHERE job_id = ${jobId} AND status = 'pending'
          RETURNING item_id, name, relative_path AS "relativePath", is_folder AS "isFolder"
        `) as any[];
        summary.errors += blocked.length;
        for (const row of blocked) {
          recentItems.push({ name: row.name, relativePath: row.relativePath, isFolder: !!row.isFolder, status: 'error', errorMessage: 'No se pudo validar la carpeta superior.' });
        }
      }
      return { summary, done: true, cancelled: false, recentItems };
    }

    let stopped = false;
    let stoppedByCancel = false;

    await runPool(items, VALIDATE_CONCURRENCY, () => stopped, async (item) => {
      const parentIsMissing = item.parentItemId !== null && item.parentStatus === 'missing';
      const destParentId: string | null = item.parentItemId === null ? destinationRootId : item.parentDestId;

      try {
        if (parentIsMissing) {
          if (item.isFolder) summary.missingFolders++; else summary.missingFiles++;
          await sql`UPDATE drive_copy_items SET status = 'missing', updated_at = NOW() WHERE item_id = ${item.id}`;
          recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: !!item.isFolder, status: 'missing' });
          if (item.isFolder && !item.scanned) await discoverSourceChildren(sql, accessToken, jobId, item);
        } else if (item.isFolder) {
          const siblings = await getDestChildren(destParentId!, item.parentItemId);
          const existing = siblings.find((f) => f.name === item.name && f.mimeType === FOLDER_MIME);
          if (existing) {
            summary.existingFolders++;
            await sql`UPDATE drive_copy_items SET status = 'exists', dest_id = ${existing.id}, updated_at = NOW() WHERE item_id = ${item.id}`;
            recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: true, status: 'exists' });
          } else {
            summary.missingFolders++;
            await sql`UPDATE drive_copy_items SET status = 'missing', updated_at = NOW() WHERE item_id = ${item.id}`;
            recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: true, status: 'missing' });
          }
          if (!item.scanned) await discoverSourceChildren(sql, accessToken, jobId, item);
        } else {
          const siblings = await getDestChildren(destParentId!, item.parentItemId);
          const existing = siblings.find((f) => f.name === item.name && f.mimeType === item.mimeType);
          if (existing) {
            summary.existingFiles++;
            await sql`UPDATE drive_copy_items SET status = 'exists', dest_id = ${existing.id}, updated_at = NOW() WHERE item_id = ${item.id}`;
            recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: false, status: 'exists' });
          } else {
            summary.missingFiles++;
            await sql`UPDATE drive_copy_items SET status = 'missing', updated_at = NOW() WHERE item_id = ${item.id}`;
            recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: false, status: 'missing' });
          }
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        summary.errors++;
        await sql`
          UPDATE drive_copy_items SET status = 'error', error_message = ${errorMessage}, updated_at = NOW()
          WHERE item_id = ${item.id}
        `;
        recentItems.push({ name: item.name, relativePath: item.relativePath, isFolder: !!item.isFolder, status: 'error', errorMessage });
      }

      if (isCancelled()) {
        stopped = true;
        stoppedByCancel = true;
      } else if (Date.now() > deadline) {
        stopped = true;
      }
    });

    if (stoppedByCancel) return { summary, done: false, cancelled: true, recentItems };
    if (stopped) return { summary, done: false, cancelled: false, recentItems };
  }
}
