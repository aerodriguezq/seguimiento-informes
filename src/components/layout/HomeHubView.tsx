import React from 'react';
import { MapPin, FileBarChart2, Settings, LogOut, ArrowRight, UserCheck } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';

// Pasa por el puente de sesión (api/auth/google/[action].ts, acción
// sso-geocampo) en vez de abrir el link directo -- así, si ya hay sesión
// aquí, Geo-Campo recibe un JWT firmado y la persona entra sin loguearse
// otra vez. Si no hay sesión, ese mismo endpoint manda a loguearse primero
// y rebota de vuelta.
const GEO_CAMPO_URL = `/api/auth/google/sso-geocampo?return=${encodeURIComponent('https://geocampo-egdn.vercel.app/panel/')}`;

// Ruta real (config_home en App.tsx) a la que App.tsx arranca derecho en el
// espacio de Configuración -- un lugar propio e independiente del shell de
// Informes (otro diseño, otra navegación), aunque la navegación hacia ahí
// sea en la misma pestaña, igual que "Informes" y "Geo-Campo".
const CONFIGURACION_URL = '/configuracion';
const CONTRATACION_URL = '/contratacion';

interface HomeHubViewProps {
  onEnterReports: () => void;
  // Sin acceso a ninguna de sus secciones (Dashboard, Informes, Proyectos,
  // Alertas, Entregas en Campo, Peticiones), la tarjeta ni se muestra --
  // igual que ya pasa con Geo Campo y Contratación.
  canOpenInformes: boolean;
  canOpenSettings: boolean;
  // Maneja datos personales: sin el permiso, la tarjeta ni se muestra.
  canOpenContratacion: boolean;
  // Sistema externo: sin el permiso, la tarjeta ni se muestra (el puente de
  // sesión en api/auth/google/[action].ts también lo exige del lado del
  // servidor -- esto no es solo esconder el botón).
  canOpenGeoCampo: boolean;
  onLogout: () => void;
}

// Primera pantalla tras iniciar sesión: elegir a cuál de los sistemas
// disponibles entrar, siempre en la MISMA pestaña -- cada tarjeta lleva a un
// espacio propio e independiente: "Informes" al shell de esta app (Sidebar +
// Dashboard), "Configuración" a su panel propio (junta la configuración de
// Informes y la de GeoCampo), "Geo-Campo" a su sistema externo. Para volver
// a esta pantalla: desde Informes o Configuración, el botón "Inicio"; desde
// GeoCampo, su propio botón "Inicio".
export const HomeHubView: React.FC<HomeHubViewProps> = ({ onEnterReports, canOpenInformes, canOpenSettings, canOpenContratacion, canOpenGeoCampo, onLogout }) => {
  const { user } = useAuth();
  // Configuración siempre ocupa un lugar (habilitada o no, muestra por qué);
  // las demás, sin el permiso, ni aparecen.
  const visibleCards = (canOpenInformes ? 1 : 0) + 1 + (canOpenContratacion ? 1 : 0) + (canOpenGeoCampo ? 1 : 0);
  const gridCols = visibleCards >= 4 ? 'max-w-6xl sm:grid-cols-2 lg:grid-cols-4' : visibleCards === 3 ? 'max-w-5xl sm:grid-cols-3' : 'max-w-3xl sm:grid-cols-2';

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-md bg-gradient-to-tr from-[#3B82F6] via-[#5238F5] to-[#8B5CF6]">
            <img src="/logo.svg" alt="" className="w-6 h-6 object-contain" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">¿A dónde quieres entrar?</h1>
            <p className="text-xs text-slate-500 mt-0.5">Hola, {user.name || user.email} -- elige un sistema para continuar.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg"
        >
          <LogOut className="h-3.5 w-3.5" />
          Cerrar sesión
        </button>
      </header>

      <div className="flex-1 flex items-center justify-center px-6 py-10">
        <div className={`w-full grid grid-cols-1 gap-5 ${gridCols}`}>
          {canOpenGeoCampo && (
            <a
              href={GEO_CAMPO_URL}
              className="group text-left bg-white rounded-2xl border border-slate-200 p-6 hover:border-emerald-400 hover:shadow-lg transition-all flex flex-col"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 group-hover:bg-emerald-100">
                <MapPin className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">Geo-Campo</h3>
              <p className="mt-1 text-xs text-slate-500 flex-1">Sistema externo de georreferenciación y visitas de campo.</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                Entrar <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </a>
          )}

          {canOpenInformes && (
            <button
              type="button"
              onClick={onEnterReports}
              className="group text-left bg-white rounded-2xl border border-slate-200 p-6 hover:border-teal-400 hover:shadow-lg transition-all flex flex-col"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-teal-50 text-teal-700 group-hover:bg-teal-100">
                <FileBarChart2 className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">Informes</h3>
              <p className="mt-1 text-xs text-slate-500 flex-1">Seguimiento de informes, alertas y proyectos.</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
                Entrar <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </button>
          )}

          {canOpenContratacion && (
            <a
              href={CONTRATACION_URL}
              className="group text-left bg-white rounded-2xl border border-slate-200 p-6 hover:border-amber-400 hover:shadow-lg transition-all flex flex-col"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700 group-hover:bg-amber-100">
                <UserCheck className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">Contratación</h3>
              <p className="mt-1 text-xs text-slate-500 flex-1">Personal contratado y cuentas de cobro por proyecto.</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                Entrar <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </a>
          )}

          {canOpenSettings ? (
            <a
              href={CONFIGURACION_URL}
              className="group text-left bg-white rounded-2xl border border-slate-200 p-6 hover:border-indigo-400 hover:shadow-lg transition-all flex flex-col"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700 group-hover:bg-indigo-100">
                <Settings className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">Configuración</h3>
              <p className="mt-1 text-xs text-slate-500 flex-1">Listas maestras de Informes y accesos de GeoCampo, en su propio espacio.</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700">
                Entrar <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </a>
          ) : (
            <div
              title="No tienes permiso para ver Configuración."
              className="text-left bg-white rounded-2xl border border-slate-200 p-6 opacity-50 cursor-not-allowed flex flex-col"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                <Settings className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">Configuración</h3>
              <p className="mt-1 text-xs text-slate-500 flex-1">Listas maestras de Informes y accesos de GeoCampo, en una pestaña aparte.</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700">
                Abrir en pestaña nueva <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
