// Dobles de prueba para '@neondatabase/serverless' y 'google-auth-library'.
// El estado vive en globalThis.__fakes para que la prueba lo configure y lo
// revise (los hooks cargan este módulo con una query distinta por librería).
const state = (globalThis.__fakes ??= {
  // session_id de app_sesiones -> { email, isAdmin }
  appSessions: new Map(),
  queries: [],
  googleTokenExchanges: 0,
  googleEmail: 'cuenta@ejemplo.com',
});

export function neon() {
  return async (strings, ...values) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    state.queries.push({ text, values });
    if (text.includes('FROM app_sesiones s JOIN usuarios_autorizados u')) {
      const session = state.appSessions.get(values[0]);
      return session ? [{ email: session.email, isAdmin: session.isAdmin, permissions: {}, name: null }] : [];
    }
    if (text.includes('FROM usuarios_autorizados WHERE email =')) {
      return [...state.appSessions.values()].some((s) => s.email === values[0]) ? [{ email: values[0] }] : [];
    }
    return [];
  };
}

export class OAuth2Client {
  generateAuthUrl({ state: oauthState }) {
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(oauthState)}`;
  }
  async getToken() {
    state.googleTokenExchanges += 1;
    return { tokens: { access_token: 'ya29.prueba', refresh_token: '1//prueba', scope: 'https://www.googleapis.com/auth/gmail.send' } };
  }
  setCredentials() {}
}
