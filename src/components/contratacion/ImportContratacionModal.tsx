import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload, X } from 'lucide-react';
import { Project } from '../../types';
import { contratacionRequest } from './contratacionShared';
import { leerPlantilla, PlantillaLeida } from './contratacionExcel';

interface ImportContratacionModalProps {
  projects: Project[]; // solo los que tienen Contratación activa
  currentProjectId: string;
  onClose: () => void;
  onImported: (projectId: string) => Promise<void>;
}

export const ImportContratacionModal: React.FC<ImportContratacionModalProps> = ({ projects, currentProjectId, onClose, onImported }) => {
  const [projectId, setProjectId] = useState(projects.some((p) => p.id === currentProjectId) ? currentProjectId : '');
  const [periodo, setPeriodo] = useState('');
  const [fileName, setFileName] = useState('');
  const [plantilla, setPlantilla] = useState<PlantillaLeida | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ created: number; skipped: string[] } | null>(null);

  const conCuenta = plantilla?.filas.filter((f) => f.cuenta).length ?? 0;

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setPlantilla(null);
    setFileName(file.name);
    setIsBusy(true);
    try {
      setPlantilla(await leerPlantilla(await file.arrayBuffer()));
    } catch {
      setError('No fue posible leer el archivo. Verifica que sea un Excel (.xlsx).');
    } finally {
      setIsBusy(false);
    }
  };

  const handleImport = async () => {
    if (!plantilla) return;
    setIsBusy(true);
    setError('');
    try {
      const data = await contratacionRequest<{ created: number; skipped: string[] }>('POST', {}, {
        kind: 'contratacionImport',
        data: { projectId: Number(projectId), periodo, rows: plantilla.filas },
      });
      setResult(data);
      await onImported(projectId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible importar.');
    } finally {
      setIsBusy(false);
    }
  };

  const puedeImportar = Boolean(plantilla && plantilla.filas.length > 0 && plantilla.errores.length === 0 && projectId && (conCuenta === 0 || periodo)) && !isBusy;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Importar personal desde Excel">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileSpreadsheet className="h-4 w-4 text-teal-700" /> Importar personal desde Excel
          </h3>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5 text-xs">
          {result ? (
            <div className="space-y-2">
              <p className="flex items-center gap-2 text-sm font-bold text-emerald-800"><CheckCircle2 className="h-4 w-4" /> {result.created} persona(s) importadas.</p>
              {result.skipped.length > 0 && (
                <p className="text-slate-600">{result.skipped.length} ya existían en el proyecto y no se modificaron: {result.skipped.join(', ')}.</p>
              )}
            </div>
          ) : (
            <>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Proyecto de destino</span>
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 outline-none focus:border-teal-600">
                  <option value="">Elige un proyecto</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>

              <label className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 px-4 py-5 font-semibold text-slate-600 hover:border-teal-500 hover:bg-teal-50/40 ${isBusy ? 'pointer-events-none opacity-50' : ''}`}>
                <Upload className="h-4 w-4" />
                <span className="truncate">{fileName || 'Elegir el archivo de seguimiento (.xlsx)'}</span>
                <input type="file" accept=".xlsx,.xlsm" onChange={handleFile} className="sr-only" />
              </label>

              {plantilla && (
                <>
                  <p className="text-slate-700"><strong>{plantilla.filas.length}</strong> contratistas leídos, <strong>{conCuenta}</strong> con cuenta de cobro.</p>
                  {conCuenta > 0 && (
                    <label className="block space-y-1">
                      <span className="font-semibold text-slate-700">Mes de las cuentas de cobro del archivo</span>
                      <input type="month" value={periodo} onChange={(e) => setPeriodo(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 outline-none focus:border-teal-600" />
                      <span className="block text-slate-500">La plantilla no trae el mes. Entrarán como cuenta No. 1 de cada persona.</span>
                    </label>
                  )}
                  {plantilla.errores.length > 0 && <MessageList tone="error" title="Corrige esto en el archivo y vuelve a elegirlo:" items={plantilla.errores} />}
                  {plantilla.avisos.length > 0 && <MessageList tone="warning" title="Para revisar (se importa tal como viene):" items={plantilla.avisos} />}
                </>
              )}
            </>
          )}
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-700" role="alert">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">{result ? 'Cerrar' : 'Cancelar'}</button>
          {!result && (
            <button type="button" onClick={handleImport} disabled={!puedeImportar} className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50">
              {isBusy ? 'Procesando…' : `Importar${plantilla ? ` ${plantilla.filas.length}` : ''}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const MessageList: React.FC<{ tone: 'error' | 'warning'; title: string; items: string[] }> = ({ tone, title, items }) => (
  <div className={`rounded-lg border p-3 ${tone === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
    <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {title}</p>
    <ul className="mt-1.5 max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  </div>
);
