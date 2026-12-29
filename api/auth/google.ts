import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getGoogleOAuthClient, driveScope, gmailReadScope, gmailSendScope, sheetsReadScope, sessionCookie, SHARED_DRIVE_STATE_PREFIX } from '../../server/google-oauth.js';
import { getSql } from '../../server/db.js';
import { getSessionUser } from '../../server/admin-auth.js';
import { withApiMetrics } from '../../server/metrics.js';

// "Conectar Google Drive" (Fuentes Drive): fija la cuenta de Google
// COMPARTIDA que usa toda la app (Reportes, Alertas, Catálogos, Proyectos,
// las copias y los barridos). Solo un administrador con sesión iniciada
// puede empezarlo -- antes cualquiera, incluso sin usuario en la app,
// podía abrir esta ruta y dejar su propia cuenta de Google como la
// compartida. El callback vuelve a revisar que sea admin (ver
// api/auth/google/[action].ts), así que saltarse esta ruta no sirve.
async function handler(request: VercelRequest, response: VercelResponse) {
  try {
    const sql = await getSql();
    const user = await getSessionUser(request, sql);
    if (!user?.isAdmin) {
      return response.redirect(302, '/?drive=no-autorizado');
    }

    const client = await getGoogleOAuthClient();
    const state = `${SHARED_DRIVE_STATE_PREFIX}${crypto.randomUUID()}`;
    response.setHeader('Set-Cookie', sessionCookie(state, 600, 'oauth_state'));
    const url = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [driveScope, gmailReadScope, gmailSendScope, sheetsReadScope, 'openid', 'email'],
      state,
    });
    return response.redirect(302, url);
  } catch (error) {
    console.error('Google OAuth start failed', error);
    return response.status(503).json({ data: null, meta: {}, errors: ['OAuth de Google no está configurado.'] });
  }
}

export default withApiMetrics('auth-google-start', handler);
