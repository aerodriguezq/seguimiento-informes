import { getSql } from './db.js';

export const driveScope = 'https://www.googleapis.com/auth/drive';
export const gmailReadScope = 'https://www.googleapis.com/auth/gmail.readonly';
export const gmailSendScope = 'https://www.googleapis.com/auth/gmail.send';
export const sheetsReadScope = 'https://www.googleapis.com/auth/spreadsheets.readonly';

// Prefijo del estado OAuth de "Conectar Google Drive" (la conexión
// COMPARTIDA de la app). El callback solo guarda una conexión compartida si
// el estado trae este prefijo y quien vuelve es administrador.
export const SHARED_DRIVE_STATE_PREFIX = 'drive:';

export async function getGoogleOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error('Faltan GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET o GOOGLE_REDIRECT_URI.');
  }

  const { OAuth2Client } = await import('google-auth-library');
  return new OAuth2Client(clientId, clientSecret, redirectUri);
}

export function readCookie(request: { headers: { cookie?: string } }, name: string) {
  const cookies = request.headers.cookie?.split(';').map((cookie) => cookie.trim()) ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : null;
}

export async function getDriveSession(request: { headers: { cookie?: string } }) {
  const sql = await getSql();
  const sessionId = readCookie(request, 'drive_session');
  if (!sessionId) return null;

  const rows = await sql`
    SELECT session_id, google_email, token_json, expires_at
    FROM google_drive_sessions
    WHERE session_id = ${sessionId} AND expires_at > NOW()
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export function sessionCookie(value: string, maxAge = 60 * 60 * 24 * 30, name = 'drive_session') {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

// Permiso de solo lectura de hojas de la persona con sesión iniciada (no de
// la cuenta compartida de Fuentes Drive). Vive solo en su navegador, dura lo
// que dura el token de Google (1 hora) y queda atado a su sesión de la app:
// si cierra sesión o entra otra persona, deja de servir.
const SHEETS_COOKIE = 'sheets_token';

export function sheetsTokenCookie(appSessionId: string, accessToken: string, maxAge: number) {
  return sessionCookie(`${appSessionId}:${accessToken}`, maxAge, SHEETS_COOKIE);
}

export function clearSheetsTokenCookie() {
  return sessionCookie('', 0, SHEETS_COOKIE);
}

export function readSheetsToken(request: { headers: { cookie?: string } }): string | null {
  const appSessionId = readCookie(request, 'app_session');
  const value = readCookie(request, SHEETS_COOKIE);
  if (!appSessionId || !value?.startsWith(`${appSessionId}:`)) return null;
  return value.slice(appSessionId.length + 1) || null;
}

export function clearSessionCookie() {
  return sessionCookie('', 0);
}

export function clearOAuthStateCookie() {
  return sessionCookie('', 0, 'oauth_state');
}