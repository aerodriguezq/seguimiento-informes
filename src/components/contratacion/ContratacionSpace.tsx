import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, FolderKanban } from 'lucide-react';
import { Project } from '../../types';
import { useAuth } from '../../auth/AuthContext';
import { ContratacionView } from './ContratacionView';
import { ContratacionSidebar, EstadoSistema, Seccion, UserMenu } from './ContratacionShell';
import { RegresoGoogle, tomarRegresoGoogle } from './contratacionShared';

interface ContratacionSpaceProps {
  projects: Project[];
  enabledProjectIds: string[] | null; // null = aún cargando
  isLoading: boolean;
  error: string | null;
  onGoHome: () => void;
}

const STORAGE_KEY = 'contratacionProjectId';

// Espacio propio de Contratación (tarjeta del hub), separado del shell de
// Informes. Recuerda su proyecto aparte, para no cambiar el que está en
// pantalla en Informes.
export const ContratacionSpace: React.FC<ContratacionSpaceProps> = ({ projects, enabledProjectIds, isLoading, error, onGoHome }) => {
  const { user } = useAuth();
  // La sección va en la URL: recargar o volver atrás la conserva.
  const [params, setParams] = useSearchParams();
  const seccion: Seccion = params.get('seccion') === 'cuentas' ? 'cuentas' : 'personal';
  const setSeccion = (next: Seccion) => { if (next !== seccion) setParams(next === 'cuentas' ? { seccion: 'cuentas' } : {}); };
  const [estado, setEstado] = useState<EstadoSistema>({ ok: true, at: null });
  const onLoaded = useCallback((ok: boolean) => setEstado((prev) => ({ ok, at: ok ? new Date() : prev.at })), []);
  // Vuelta de Google tras dar permiso para leer la hoja: se retoma la
  // importación donde iba.
  const [regreso, setRegreso] = useState<RegresoGoogle | null>(null);
  useEffect(() => {
    const result = tomarRegresoGoogle();
    if (result) setRegreso(result);
  }, []);
  const [selectedId, setSelectedId] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY) || ''; } catch { return ''; }
  });

  const available = projects.filter((p) => enabledProjectIds?.includes(p.id));
  const current = available.find((p) => p.id === selectedId) ?? (available.length === 1 ? available[0] : null);

  const select = (id: string) => {
    setSelectedId(id);
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* localStorage puede no estar disponible */ }
  };

  const topBar = (
    <>
      {current && available.length > 1 && (
        <label className="relative flex min-w-0 items-center text-xs text-slate-600">
          <span className="sr-only">Proyecto</span>
          <select value={current.id} onChange={(e) => select(e.target.value)} className="min-w-0 max-w-56 appearance-none truncate rounded-full border border-blue-100 bg-white py-1.5 pl-3 pr-8 text-xs! font-semibold! text-slate-800 outline-none focus:border-blue-500">
            {available.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-slate-500" />
        </label>
      )}
      <UserMenu onGoHome={onGoHome} />
    </>
  );

  const renderContent = () => {
    if (error) {
      return (
        <div className="mx-auto max-w-2xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
          <p className="text-sm font-semibold text-rose-900">No se pudo cargar la información</p>
          <p className="mt-1 text-xs text-rose-700">{error}</p>
        </div>
      );
    }
    if (isLoading || enabledProjectIds === null) {
      return <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" />;
    }
    if (current) {
      return <ContratacionView key={current.id} currentProject={current} projects={projects} enabledProjectIds={enabledProjectIds} regresoGoogle={regreso} onRegresoUsado={() => setRegreso(null)} onLoaded={onLoaded} topBar={topBar} seccion={seccion} onSeccion={setSeccion} />;
    }
    if (available.length === 0) {
      return (
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <p className="text-sm font-semibold text-slate-800">Aún no hay proyectos con Contratación</p>
          <p className="mt-1 text-xs text-slate-500">
            {user.isAdmin
              ? 'Actívala con el interruptor "Contratación" en Informes, Detalle del Proyecto.'
              : 'Pídele a un administrador que la active en tu proyecto.'}
          </p>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <h2 className="text-base font-bold text-slate-900">Elige un proyecto</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {available.map((p) => (
            <button key={p.id} type="button" onClick={() => select(p.id)} className="rounded-2xl border border-slate-200 bg-white p-5 text-left transition-all hover:border-blue-400 hover:shadow-lg">
              <FolderKanban className="h-5 w-5 text-blue-600" />
              <p className="mt-3 text-sm font-bold text-slate-900">{p.name}</p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500">BPIN: {p.bpin}</p>
            </button>
          ))}
        </div>
      </div>
    );
  };

  const showsView = !error && !isLoading && enabledProjectIds !== null && current;
  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-[#f4f8ff] to-[#e6effd] font-sans text-slate-900 antialiased lg:flex-row">
      <ContratacionSidebar estado={estado} seccion={seccion} onSeccion={setSeccion} onGoHome={onGoHome} />
      <main className="min-w-0 flex-1 px-3 pb-3 pt-2.5 sm:px-5">
        {!showsView && <div className="mb-6 flex justify-end">{topBar}</div>}
        {renderContent()}
      </main>
    </div>
  );
};
