import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sign as edSign, createPrivateKey } from 'node:crypto';
import {
  getGoogleOAuthClient,
  readCookie,
  sessionCookie,
  clearOAuthStateCookie,
  clearSessionCookie,
  clearSheetsTokenCookie,
  driveScope,
  sheetsReadScope,
  sheetsTokenCookie,
  SHARED_DRIVE_STATE_PREFIX,
} from '../../../server/google-oauth.js';
import { getSql } from '../../../server/db.js';
import { getModuleLevelRequest, getSessionUser } from '../../../server/admin-auth.js';
import { withApiMetrics } from '../../../server/metrics.js';

function base64url(input: Buffer | string): string {
  return (typeof input === 'string' ? Buffer.from(input) : input).toString('base64url');
}

// Ojo: esto NO mira la cookie drive_session de quien pregunta -- mira si la
// conexión COMPARTIDA por toda la app (la que usa getConnectedAccessToken
// en api/reports.ts, api/alerts, api/catalogs, api/projects) está sana.
// Antes miraba la cookie del navegador, lo que daba "no conectado" en un
// equipo nuevo aunque otro admin ya hubiera conectado la cuenta desde el
// suyo -- y es el chequeo que necesita el auto-reconectar al iniciar
// sesión (AuthContext.tsx), que no tiene ninguna cookie de Drive propia.
//
// Solo responde a quien tiene sesión en la app (antes cualquiera veía qué
// correo de Google era la conexión compartida), y solo cuenta las filas
// marcadas es_compartida (migración 078) -- las de cada inicio de sesión
// normal ya no se confunden con la compartida.
async function status(request: VercelRequest, response: VercelResponse) {
  try {
    const sql = await getSql();
    if (!(await getSessionUser(request, sql))) {
      return response.status(401).json({ data: null, meta: {}, errors: ['Inicia sesión primero.'] });
    }
    const [row] = await sql`
      SELECT google_email FROM google_drive_sessions
      WHERE expires_at > NOW() AND es_compartida = TRUE ORDER BY created_at DESC LIMIT 1
    `;
    return response.status(200).json({ data: { connected: Boolean(row), email: row?.google_email ?? null }, meta: {}, errors: [] });
  } catch (error) {
    console.error('Google OAuth status failed', error);
    return response.status(503).json({ data: null, meta: {}, errors: ['No fue posible consultar la conexión Google.'] });
  }
}

async function logout(request: VercelRequest, response: VercelResponse) {
  const sessionId = readCookie(request, 'drive_session');
  if (sessionId) {
    const sql = await getSql();
    await sql`DELETE FROM google_drive_sessions WHERE session_id = ${sessionId}`;
  }
  response.setHeader('Set-Cookie', clearSessionCookie());
  return response.status(200).json({ data: { connected: false }, meta: {}, errors: [] });
}

// Login general de la app: reutiliza el mismo cliente OAuth y la misma URI
// de redirección ya autorizada en Google Cloud. Además de identidad, pide de
// una vez el permiso de Drive -- así cada quien queda con su propia cuenta
// de Google conectada para Contratación (vincular carpetas, subir el
// certificado de aportes) con solo loguearse, sin un paso aparte en
// "Fuentes Drive" (eso sigue existiendo, pero solo para la conexión
// COMPARTIDA que usan Peticiones/Reportes/Alertas/Proyectos). access_type
// offline + prompt consent, para que Google mande refresh_token siempre
// (si no, solo lo manda la primera vez que la persona autoriza Drive). El
// estado codifica "app:" para que el callback sepa que es este flujo.
async function appLoginStart(request: VercelRequest, response: VercelResponse) {
  try {
    const client = await getGoogleOAuthClient();
    const state = `app:${crypto.randomUUID()}`;
    response.setHeader('Set-Cookie', sessionCookie(state, 600, 'oauth_state'));
    const url = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: ['openid', 'email', 'profile', driveScope],
      state,
    });
    return response.redirect(302, url);
  } catch (error) {
    console.error('App login start failed', error);
    return response.status(503).json({ data: null, meta: {}, errors: ['OAuth de Google no está configurado.'] });
  }
}

async function appStatus(request: VercelRequest, response: VercelResponse) {
  try {
    const sessionId = readCookie(request, 'app_session');
    if (!sessionId) return response.status(200).json({ data: null, meta: {}, errors: [] });

    const sql = await getSql();
    const [row] = await sql`
      SELECT u.email, u.nombre AS name, u.es_admin AS "isAdmin", u.permisos AS permissions
      FROM app_sesiones s
      JOIN usuarios_autorizados u ON u.email = s.email
      WHERE s.session_id = ${sessionId} AND s.expires_at > NOW() AND u.activo = TRUE
    `;
    return response.status(200).json({ data: row || null, meta: {}, errors: [] });
  } catch (error) {
    console.error('App status failed', error);
    return response.status(503).json({ data: null, meta: {}, errors: ['No fue posible consultar la sesión.'] });
  }
}

async function appLogout(request: VercelRequest, response: VercelResponse) {
  const sessionId = readCookie(request, 'app_session');
  if (sessionId) {
    const sql = await getSql();
    await sql`DELETE FROM app_sesiones WHERE session_id = ${sessionId}`;
  }
  response.setHeader('Set-Cookie', [sessionCookie('', 0, 'app_session'), clearSheetsTokenCookie()]);
  return response.status(200).json({ data: null, meta: {}, errors: [] });
}

// Permiso para que Contratación lea hojas de Google con la cuenta de quien
// tiene la sesión iniciada. El estado codifica "sheets:" para que el callback
// NUNCA lo confunda con "Conectar Google Drive" (que reemplazaría la conexión
// compartida de toda la app). Sin prompt: Google solo pregunta la primera vez.
async function sheetsStart(request: VercelRequest, response: VercelResponse) {
  try {
    const sql = await getSql();
    const user = await getSessionUser(request, sql);
    if (!user || (await getModuleLevelRequest(request, sql, 'contratacion')) !== 'edit') {
      return response.redirect(302, '/');
    }
    const client = await getGoogleOAuthClient();
    const state = `sheets:${crypto.randomUUID()}`;
    response.setHeader('Set-Cookie', sessionCookie(state, 600, 'oauth_state'));
    return response.redirect(302, client.generateAuthUrl({
      access_type: 'online',
      scope: ['openid', 'email', sheetsReadScope],
      login_hint: user.email,
      state,
    }));
  } catch (error) {
    console.error('Google Sheets OAuth start failed', error);
    return response.redirect(302, '/contratacion?hoja=error');
  }
}

async function sheetsCallback(request: VercelRequest, response: VercelResponse) {
  const finish = (result: string, cookies: string[] = []) => {
    response.setHeader('Set-Cookie', [clearOAuthStateCookie(), ...cookies]);
    return response.redirect(302, `/contratacion?hoja=${result}`);
  };
  try {
    // Si la persona cancela, Google vuelve con ?error= y sin código.
    const code = typeof request.query.code === 'string' ? request.query.code : '';
    if (!code) return finish('cancelado');

    const sql = await getSql();
    const appSessionId = readCookie(request, 'app_session');
    const user = await getSessionUser(request, sql);
    if (!user || !appSessionId) return finish('error');

    const client = await getGoogleOAuthClient();
    const { tokens } = await client.getToken(code);
    // En la pantalla de Google se puede desmarcar el permiso de hojas.
    if (!tokens.access_token || !tokens.scope?.split(' ').includes(sheetsReadScope)) return finish('cancelado');

    const userResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const googleUser = await userResponse.json();
    if (String(googleUser.email ?? '').trim().toLowerCase() !== user.email.trim().toLowerCase()) return finish('otra-cuenta');

    const seconds = tokens.expiry_date ? Math.floor((tokens.expiry_date - Date.now()) / 1000) - 60 : 3000;
    return finish('ok', [sheetsTokenCookie(appSessionId, tokens.access_token, Math.min(3600, Math.max(0, seconds)))]);
  } catch (error) {
    console.error('Google Sheets OAuth callback failed', error);
    return finish('error');
  }
}

// Permitidos EXACTOS como prefijo de "return" -- cualquier otro valor se
// rechaza con 400. Sin esta lista, "return" sería una redirección abierta
// (open redirect): cualquiera podría mandar a alguien autenticado aquí a
// "https://informes-egdn.vercel.app/api/auth/google/sso-geocampo?return=https://sitio-malicioso.com/#sso=<jwt>"
// y quedarse con un JWT válido de esa persona.
const SSO_GEOCAMPO_ALLOWED_RETURN_PREFIXES = [
  'https://geocampo-egdn.vercel.app/panel/',
  'https://geocampo-69fy.vercel.app/panel/',
];
const SSO_GEOCAMPO_DEFAULT_RETURN = SSO_GEOCAMPO_ALLOWED_RETURN_PREFIXES[0];
const SSO_GEOCAMPO_POST_LOGIN_PATH = '/api/auth/google/sso-geocampo';

// Puente de sesión hacia Geo-Campo (sistema externo, otro proyecto en
// Vercel): si ya hay sesión de Seguimiento, firma un JWT corto (EdDSA /
// Ed25519) con el correo autorizado y redirige a Geo-Campo con el JWT en el
// FRAGMENTO de la URL (después de "#"), nunca en la query -- el fragmento
// nunca viaja al servidor ni queda en logs de acceso. Si no hay sesión,
// manda a loguearse aquí primero (reutilizando el mismo flujo OAuth de
// app-login-start) y usa una cookie corta para recordar que hay que volver
// a este mismo endpoint una vez vuelva del login.
function signGeoCampoJwt(email: string, name: string | null): string {
  const privateKeyPem = process.env.SSO_PRIVATE_KEY;
  if (!privateKeyPem) {
    throw new Error('El inicio de sesión con Geo-Campo no está configurado.');
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  const header = { alg: 'EdDSA', typ: 'JWT' };
  const payload = {
    iss: 'https://informes-egdn.vercel.app',
    aud: 'geocampo',
    sub: email.trim().toLowerCase(),
    name,
    iat: nowSeconds,
    exp: nowSeconds + 60,
    jti: crypto.randomUUID(),
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = edSign(null, Buffer.from(signingInput), createPrivateKey(privateKeyPem));
  return `${signingInput}.${base64url(signature)}`;
}

async function ssoGeoCampo(request: VercelRequest, response: VercelResponse) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');

  const rawReturn = typeof request.query.return === 'string' ? request.query.return : '';
  const returnUrl = rawReturn || SSO_GEOCAMPO_DEFAULT_RETURN;
  if (!SSO_GEOCAMPO_ALLOWED_RETURN_PREFIXES.some((prefix) => returnUrl.startsWith(prefix))) {
    return response.status(400).send('El parámetro "return" no está permitido.');
  }

  try {
    const sql = await getSql();
    const sessionId = readCookie(request, 'app_session');
    const [authorizedUser] = sessionId
      ? ((await sql`
          SELECT u.email, u.nombre AS name
          FROM app_sesiones s
          JOIN usuarios_autorizados u ON u.email = s.email
          WHERE s.session_id = ${sessionId} AND s.expires_at > NOW() AND u.activo = TRUE
        `) as any[])
      : [];

    // Modo JSON (sin redirección): lo usa ConfigSpace.tsx para pedir el JWT
    // con un fetch normal de la página de arriba -- ahí la cookie app_session
    // SÍ viaja siempre (navegación de nivel superior, mismo sitio). Si en vez
    // de esto el <iframe> navegaba él mismo hasta acá, la cookie podía no
    // viajar (restricciones de cookies de terceros en navegación anidada) y
    // esta ruta terminaba mandando a loguearse A GOOGLE DENTRO DEL IFRAME --
    // Google nunca deja que su propio login se enmarque, así que la persona
    // veía un 403 crudo de Google en vez de cualquier pantalla nuestra.
    if (request.query.format === 'json') {
      if (!authorizedUser) {
        return response.status(401).json({ data: null, meta: {}, errors: ['No hay sesión de Seguimiento activa.'] });
      }
      if ((await getModuleLevelRequest(request, sql, 'geocampo')) === 'none') {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso para acceder a Geo-Campo.'] });
      }
      try {
        const jwt = signGeoCampoJwt(authorizedUser.email, authorizedUser.name);
        return response.status(200).json({ data: { jwt, returnUrl }, meta: {}, errors: [] });
      } catch (error) {
        return response.status(503).json({ data: null, meta: {}, errors: [error instanceof Error ? error.message : 'No fue posible firmar el pase.'] });
      }
    }

    if (!authorizedUser) {
      // Mismo flujo que appLoginStart, pero agregando la cookie post_login
      // (corta, HttpOnly) para que el callback sepa a dónde volver -- sin
      // reusar appLoginStart tal cual porque esta además necesita fijar esa
      // segunda cookie en la misma respuesta.
      const client = await getGoogleOAuthClient();
      const state = `app:${crypto.randomUUID()}`;
      const postLoginTarget = `${SSO_GEOCAMPO_POST_LOGIN_PATH}?return=${encodeURIComponent(returnUrl)}`;
      response.setHeader('Set-Cookie', [
        sessionCookie(state, 600, 'oauth_state'),
        sessionCookie(postLoginTarget, 600, 'post_login'),
      ]);
      const url = client.generateAuthUrl({
        access_type: 'online',
        prompt: 'select_account',
        scope: ['openid', 'email', 'profile'],
        state,
      });
      return response.redirect(302, url);
    }

    if ((await getModuleLevelRequest(request, sql, 'geocampo')) === 'none') {
      return response.status(403).send('No tienes permiso para acceder a Geo-Campo.');
    }

    let jwt: string;
    try {
      jwt = signGeoCampoJwt(authorizedUser.email, authorizedUser.name);
    } catch (error) {
      return response.status(503).send(error instanceof Error ? error.message : 'El inicio de sesión con Geo-Campo no está configurado.');
    }

    return response.redirect(302, `${returnUrl}#sso=${jwt}`);
  } catch (error) {
    console.error('SSO Geo-Campo failed', error);
    return response.status(500).send('No fue posible iniciar sesión en Geo-Campo.');
  }
}

async function callback(request: VercelRequest, response: VercelResponse) {
  try {
    const stateCookie = readCookie(request, 'oauth_state');
    const state = typeof request.query.state === 'string' ? request.query.state : '';
    if (!stateCookie || stateCookie !== state) {
      return response.status(400).send('Estado OAuth inválido.');
    }
    if (state.startsWith('sheets:')) return await sheetsCallback(request, response);

    const isAppLogin = state.startsWith('app:');
    const isSharedDrive = state.startsWith(SHARED_DRIVE_STATE_PREFIX);
    if (!isAppLogin && !isSharedDrive) {
      response.setHeader('Set-Cookie', clearOAuthStateCookie());
      return response.status(400).send('Estado OAuth inválido.');
    }

    const code = typeof request.query.code === 'string' ? request.query.code : '';
    if (!code) return response.status(400).send('Google no devolvió un código OAuth.');

    const sql = await getSql();

    // La conexión COMPARTIDA solo la puede fijar un administrador con sesión
    // iniciada. Se revisa ANTES de canjear el código con Google: a quien no
    // es admin no se le pide ni se le guarda ningún token.
    const sharedDriveAdmin = isSharedDrive ? await getSessionUser(request, sql) : null;
    if (isSharedDrive && !sharedDriveAdmin?.isAdmin) {
      response.setHeader('Set-Cookie', clearOAuthStateCookie());
      return response.redirect(302, '/?drive=no-autorizado');
    }

    const client = await getGoogleOAuthClient();
    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);
    const userResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const user = await userResponse.json();
    if (!user.email) return response.status(400).send('No se pudo identificar la cuenta Google.');
    // Los correos se guardan en minúsculas en toda la app (usuarios_autorizados,
    // app_sesiones); Google a veces devuelve el correo con mayúsculas tal como
    // esté configurado en la cuenta, y una comparación exacta sin normalizar
    // rechaza a un usuario correctamente autorizado.
    const normalizedEmail = String(user.email).trim().toLowerCase();

    if (isAppLogin) {
      const [authorizedUser] = await sql`
        SELECT email FROM usuarios_autorizados WHERE email = ${normalizedEmail} AND activo = TRUE
      `;
      if (!authorizedUser) {
        response.setHeader('Set-Cookie', clearOAuthStateCookie());
        return response.redirect(302, '/?login=unauthorized');
      }

      const sessionId = crypto.randomUUID();
      await sql`
        INSERT INTO app_sesiones (session_id, email, expires_at)
        VALUES (${sessionId}, ${normalizedEmail}, NOW() + INTERVAL '30 days')
      `;

      // Queda también como la cuenta de Google Drive de esta persona para
      // Contratación (ver cuentaDeGoogleConectada en contratacion.ts) -- con
      // access_type offline + prompt consent en appLoginStart, Google manda
      // refresh_token en cada login, así que siempre hay uno fresco acá.
      if (tokens.refresh_token) {
        await sql`
          INSERT INTO google_drive_sessions (session_id, google_email, token_json, expires_at, app_user_email)
          VALUES (${crypto.randomUUID()}, ${normalizedEmail}, ${JSON.stringify(tokens)}, NOW() + INTERVAL '30 days', ${normalizedEmail})
        `;
      }

      const cookiesToSet = [sessionCookie(sessionId, 60 * 60 * 24 * 30, 'app_session'), clearOAuthStateCookie()];

      // Si este login vino de ssoGeoCampo (sin sesión, mandó a loguearse
      // antes de poder firmar el JWT), post_login guarda a dónde volver.
      // Solo se sigue si apunta a nuestra propia ruta SSO -- la pusimos
      // nosotros mismos, pero no hay razón para seguir ninguna otra cosa.
      const postLogin = readCookie(request, 'post_login');
      if (postLogin && postLogin.startsWith('/api/auth/google/sso-geocampo')) {
        cookiesToSet.push(sessionCookie('', 0, 'post_login'));
        response.setHeader('Set-Cookie', cookiesToSet);
        return response.redirect(302, postLogin);
      }

      response.setHeader('Set-Cookie', cookiesToSet);
      return response.redirect(302, '/');
    }

    // Conexión COMPARTIDA (es_compartida = TRUE, migración 078): solo
    // llega aquí un administrador (revisado arriba). Queda registrado qué
    // admin la conectó -- así Contratación también puede usarla como la
    // cuenta propia de ese admin (ver cuentaDeGoogleConectada en
    // contratacion.ts).
    const sessionId = crypto.randomUUID();
    await sql`
      INSERT INTO google_drive_sessions (session_id, google_email, token_json, expires_at, app_user_email, es_compartida)
      VALUES (${sessionId}, ${normalizedEmail}, ${JSON.stringify(tokens)}, NOW() + INTERVAL '30 days', ${sharedDriveAdmin!.email}, TRUE)
    `;
    response.setHeader('Set-Cookie', [sessionCookie(sessionId), clearOAuthStateCookie()]);
    return response.redirect(302, '/?drive=connected');
  } catch (error) {
    console.error('Google OAuth callback failed', error);
    return response.status(500).send('No fue posible completar la conexión con Google.');
  }
}

function handler(request: VercelRequest, response: VercelResponse) {
  const action = typeof request.query.action === 'string' ? request.query.action : '';
  switch (action) {
    case 'status':
      return status(request, response);
    case 'logout':
      return logout(request, response);
    case 'callback':
      return callback(request, response);
    case 'app-login-start':
      return appLoginStart(request, response);
    case 'app-status':
      return appStatus(request, response);
    case 'app-logout':
      return appLogout(request, response);
    case 'sheets-start':
      return sheetsStart(request, response);
    case 'sso-geocampo':
      return ssoGeoCampo(request, response);
    default:
      return response.status(404).json({ data: null, meta: {}, errors: ['Ruta no encontrada.'] });
  }
}

export default withApiMetrics(
  (request) => `auth-google-${typeof request.query.action === 'string' ? request.query.action : 'unknown'}`,
  handler,
);
