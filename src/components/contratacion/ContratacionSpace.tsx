import React, { useEffect, useState } from 'react';
import { ArrowLeft, FolderKanban } from 'lucide-react';
import { Project } from '../../types';
import { useAuth } from '../../auth/AuthContext';
import { ContratacionView } from './ContratacionView';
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
      return <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-teal-600" />;
    }
    if (current) {
      return <ContratacionView key={current.id} currentProject={current} projects={projects} enabledProjectIds={enabledProjectIds} regresoGoogle={regreso} onRegresoUsado={() => setRegreso(null)} />;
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
            <button key={p.id} type="button" onClick={() => select(p.id)} className="rounded-2xl border border-slate-200 bg-white p-5 text-left transition-all hover:border-amber-400 hover:shadow-lg">
              <FolderKanban className="h-5 w-5 text-amber-700" />
              <p className="mt-3 text-sm font-bold text-slate-900">{p.name}</p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500">BPIN: {p.bpin}</p>
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-100 font-sans text-slate-900 antialiased">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <button type="button" onClick={onGoHome} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
          <ArrowLeft className="h-3.5 w-3.5" /> Inicio
        </button>
        {current && available.length > 1 && (
          <label className="flex min-w-0 items-center gap-2 text-xs text-slate-500">
            Proyecto
            <select value={current.id} onChange={(e) => select(e.target.value)} className="min-w-0 max-w-64 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-teal-600">
              {available.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
      </header>
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{renderContent()}</main>
    </div>
  );
};
