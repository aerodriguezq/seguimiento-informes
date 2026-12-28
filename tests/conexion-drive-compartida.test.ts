// Prueba que la conexión COMPARTIDA de Google (Fuentes Drive) solo la puede
// fijar un administrador. Correr con:  npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = 'postgres://prueba';
process.env.GOOGLE_CLIENT_ID = 'id-prueba';
process.env.GOOGLE_CLIENT_SECRET = 'secreto-prueba';
process.env.GOOGLE_REDIRECT_URI = 'https://ejemplo.test/api/auth/google/callback';

type Fakes = {
  appSessions: Map<string, { email: string; isAdmin: boolean }>;
  queries: { text: string; values: unknown[] }[];
  googleTokenExchanges: number;
  googleEmail: string;
};
const fakes = ((globalThis as any).__fakes ??= {
  appSessions: new Map(),
  queries: [],
  googleTokenExchanges: 0,
  googleEmail: 'cuenta@ejemplo.com',
}) as Fakes;

globalThis.fetch = (async () => new Response(JSON.stringify({ email: fakes.googleEmail }))) as typeof fetch;

const { default: startHandler } = await import('../api/auth/google.ts');
const { default: actionHandler } = await import('../api/auth/google/[action].ts');
const { getConnectedAccessToken } = await import('../server/google-drive.ts');
const { getSql } = await import('../server/db.ts');

type FakeResponse = { statusCode: number; location?: string; body?: unknown; headers: Record<string, unknown> };

async function call(handler: (req: any, res: any) => unknown, { query = {}, cookies = {} as Record<string, string> } = {}) {
  const result: FakeResponse = { statusCode: 200, headers: {} };
  const res: any = {
    status(code: number) { result.statusCode = code; return res; },
    json(body: unknown) { result.body = body; return res; },
    send(body: unknown) { result.body = body; return res; },
    redirect(code: number, url: string) { result.statusCode = code; result.location = url; return res; },
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return res; },
  };
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  await handler({ method: 'GET', query, headers: { cookie } }, res);
  return result;
}

const drivesGuardados = () => fakes.queries.filter((q) => q.text.startsWith('INSERT INTO google_drive_sessions'));

beforeEach(() => {
  fakes.appSessions.clear();
  fakes.appSessions.set('sesion-admin', { email: 'admin@ejemplo.com', isAdmin: true });
  fakes.appSessions.set('sesion-usuario', { email: 'usuario@ejemplo.com', isAdmin: false });
  fakes.queries.length = 0;
  fakes.googleTokenExchanges = 0;
  fakes.googleEmail = 'cuenta@ejemplo.com';
});

test('sin sesión no se puede empezar "Conectar Google Drive"', async () => {
  const res = await call(startHandler);
  assert.equal(res.statusCode, 302);
  assert.equal(res.location, '/?drive=no-autorizado');
});

test('un usuario que no es admin no puede empezar "Conectar Google Drive"', async () => {
  const res = await call(startHandler, { cookies: { app_session: 'sesion-usuario' } });
  assert.equal(res.location, '/?drive=no-autorizado');
});

test('un admin sí empieza el flujo, con estado "drive:"', async () => {
  const res = await call(startHandler, { cookies: { app_session: 'sesion-admin' } });
  assert.equal(res.statusCode, 302);
  assert.match(res.location ?? '', /^https:\/\/accounts\.google\.com\/.*state=drive%3A/);
});

for (const [caso, cookies] of [
  ['una cuenta sin sesión en la app', {}],
  ['un usuario que no es admin', { app_session: 'sesion-usuario' }],
] as const) {
  test(`callback: ${caso} no puede reemplazar la conexión compartida`, async () => {
    fakes.googleEmail = 'extrano@gmail.com';
    const res = await call(actionHandler, {
      query: { action: 'callback', state: 'drive:abc', code: 'codigo' },
      cookies: { ...cookies, oauth_state: 'drive:abc' },
    });
    assert.equal(res.statusCode, 302);
    assert.equal(res.location, '/?drive=no-autorizado');
    assert.equal(fakes.googleTokenExchanges, 0, 'no se debe canjear el código con Google');
    assert.equal(drivesGuardados().length, 0, 'no se debe guardar ninguna conexión');
  });
}

test('callback: el estado viejo sin prefijo (el hueco anterior) se rechaza', async () => {
  const res = await call(actionHandler, {
    query: { action: 'callback', state: 'abc', code: 'codigo' },
    cookies: { oauth_state: 'abc' },
  });
  assert.equal(res.statusCode, 400);
  assert.equal(fakes.googleTokenExchanges, 0);
  assert.equal(drivesGuardados().length, 0);
});

test('callback: un admin sí guarda la conexión, marcada como compartida', async () => {
  const res = await call(actionHandler, {
    query: { action: 'callback', state: 'drive:abc', code: 'codigo' },
    cookies: { app_session: 'sesion-admin', oauth_state: 'drive:abc' },
  });
  assert.equal(res.location, '/?drive=connected');
  const [insert] = drivesGuardados();
  assert.ok(insert, 'debe guardar la conexión');
  assert.match(insert.text, /es_compartida/);
  assert.ok(insert.text.includes('TRUE'));
  assert.equal(insert.values[3], 'admin@ejemplo.com', 'queda registrado qué admin la conectó');
});

test('un inicio de sesión normal no queda marcado como conexión compartida', async () => {
  fakes.googleEmail = 'usuario@ejemplo.com';
  const res = await call(actionHandler, {
    query: { action: 'callback', state: 'app:abc', code: 'codigo' },
    cookies: { oauth_state: 'app:abc' },
  });
  assert.equal(res.location, '/');
  const [insert] = drivesGuardados();
  assert.ok(insert);
  assert.doesNotMatch(insert.text, /es_compartida/);
});

test('el estado de la conexión pide sesión y solo mira la compartida', async () => {
  const sinSesion = await call(actionHandler, { query: { action: 'status' } });
  assert.equal(sinSesion.statusCode, 401);
  await call(actionHandler, { query: { action: 'status' }, cookies: { app_session: 'sesion-usuario' } });
  const consulta = fakes.queries.find((q) => q.text.startsWith('SELECT google_email FROM google_drive_sessions'));
  assert.match(consulta?.text ?? '', /es_compartida = TRUE/);
});

test('la app (reportes, alertas, catálogos...) solo usa la conexión compartida', async () => {
  const sql = await getSql();
  assert.equal(await getConnectedAccessToken(sql as any), null);
  const consulta = fakes.queries.find((q) => q.text.includes('FROM google_drive_sessions'));
  assert.match(consulta?.text ?? '', /es_compartida = TRUE/);
});
