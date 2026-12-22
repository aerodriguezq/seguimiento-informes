import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Clock, LogIn, ShieldAlert, ShieldCheck } from 'lucide-react';

export type PermissionModule = 'dashboard' | 'reports' | 'projects' | 'alerts' | 'lists' | 'drive_links' | 'seguimiento' | 'peticiones' | 'file_cleaner' | 'performance' | 'contratacion' | 'geocampo';
export type PermissionLevel = 'none' | 'view' | 'edit';

// Nivel con el que arranca un módulo para un usuario no-admin cuando no hay
// un permiso explícito guardado. Los módulos históricos quedan en 'edit'
// para no cambiar el comportamiento ya existente; cualquier módulo NUEVO
// que se agregue de aquí en adelante debe quedar en 'none' por defecto --
// solo admins lo ven hasta que se active explícitamente por usuario en
// Usuarios Autorizados.
const MODULE_DEFAULT_LEVEL: Record<PermissionModule, PermissionLevel> = {
  dashboard: 'edit',
  reports: 'edit',
  projects: 'edit',
  alerts: 'edit',
  lists: 'edit',
  drive_links: 'edit',
  seguimiento: 'edit',
  peticiones: 'edit',
  file_cleaner: 'none',
  performance: 'none',
  contratacion: 'none',
  geocampo: 'none',
};

interface AuthUser {
  email: string;
  name: string | null;
  isAdmin: boolean;
  permissions: Partial<Record<PermissionModule, PermissionLevel>>;
}

interface AuthContextValue {
  user: AuthUser;
  logout: () => Promise<void>;
  canView: (module: PermissionModule) => boolean;
  canEdit: (module: PermissionModule) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider.');
  return ctx;
}

// Si no hay ninguna interacción (clic, tecla, scroll, movimiento de mouse)
// en este tiempo, se cierra la sesión sola y se vuelve a pedir el ingreso --
// puramente del lado del navegador: no depende de que cierta llamada al
// backend se haya hecho, solo de que la persona haya estado usando la
// página de verdad.
const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const IDLE_CHECK_INTERVAL_MS = 60 * 1000;
const ACTIVITY_EVENTS = ['mousedown', 'keydown', 'scroll', 'touchstart', 'mousemove'] as const;

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<'loading' | 'anonymous' | 'authenticated'>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [wasUnauthorized, setWasUnauthorized] = useState(false);
  const [wasIdleTimeout, setWasIdleTimeout] = useState(false);
  const lastActivityRef = useRef(Date.now());

  useEffect(() => {
    const init = async () => {
      if (new URLSearchParams(window.location.search).get('login') === 'unauthorized') {
        setWasUnauthorized(true);
        window.history.replaceState({}, '', window.location.pathname);
      }
      try {
        const response = await fetch('/api/auth/google/app-status');
        const payload = await response.json();
        if (payload.data) {
          // Un admin sin la conexión compartida de Drive/Gmail/Sheets sana
          // (la que usan los correos automáticos, el barrido de alertas y
          // la importación de hojas) se manda directo a esa pantalla de
          // permisos de Google -- así nadie tiene que acordarse de ir a
          // Fuentes Drive aparte. Si ya está sana, esto es invisible.
          if (payload.data.isAdmin) {
            try {
              const driveStatusResponse = await fetch('/api/auth/google/status');
              const driveStatusPayload = await driveStatusResponse.json();
              if (!driveStatusPayload.data?.connected) {
                window.location.href = '/api/auth/google';
                return;
              }
            } catch {
              // No bloquea el login si esta verificación falla -- el admin
              // puede seguir usando la app y reconectar a mano si hace falta.
            }
          }
          setUser(payload.data);
          setStatus('authenticated');
        } else {
          setStatus('anonymous');
        }
      } catch {
        setStatus('anonymous');
      }
    };
    void init();
  }, []);

  const logout = async () => {
    await fetch('/api/auth/google/app-logout', { method: 'POST' });
    setUser(null);
    setStatus('anonymous');
  };

  useEffect(() => {
    if (status !== 'authenticated') return;
    lastActivityRef.current = Date.now();
    const markActive = () => { lastActivityRef.current = Date.now(); };
    ACTIVITY_EVENTS.forEach((eventName) => window.addEventListener(eventName, markActive, { passive: true }));
    const intervalId = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
        setWasIdleTimeout(true);
        void logout();
      }
    }, IDLE_CHECK_INTERVAL_MS);
    return () => {
      ACTIVITY_EVENTS.forEach((eventName) => window.removeEventListener(eventName, markActive));
      window.clearInterval(intervalId);
    };
  }, [status]);

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-teal-600" />
      </div>
    );
  }

  if (status === 'anonymous' || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Seguimiento de Informes</h1>
          <p className="mt-1.5 text-xs text-slate-500">
            Inicia sesión con una cuenta de Google autorizada para continuar.
          </p>
          {wasUnauthorized && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-left text-xs text-rose-700">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Esa cuenta de Google no está autorizada para usar esta aplicación. Contacta al administrador.</span>
            </div>
          )}
          {wasIdleTimeout && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-left text-xs text-amber-800">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Tu sesión se cerró por 2 horas sin actividad. Inicia sesión de nuevo para continuar.</span>
            </div>
          )}
          <a
            href="/api/auth/google/app-login-start"
            className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800"
          >
            <LogIn className="h-3.5 w-3.5" />
            Iniciar sesión con Google
          </a>
          <p className="mt-4 text-[11px] text-slate-400">
            Al usar esta plataforma, tus datos se tratan según el{' '}
            <a href="/privacidad.html" target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-600">
              aviso de privacidad
            </a>
            .
          </p>
        </div>
      </div>
    );
  }

  const levelOf = (module: PermissionModule): PermissionLevel => {
    if (user.isAdmin) return 'edit';
    return user.permissions[module] ?? MODULE_DEFAULT_LEVEL[module];
  };
  const canView = (module: PermissionModule) => levelOf(module) !== 'none';
  const canEdit = (module: PermissionModule) => levelOf(module) === 'edit';

  return <AuthContext.Provider value={{ user, logout, canView, canEdit }}>{children}</AuthContext.Provider>;
};
