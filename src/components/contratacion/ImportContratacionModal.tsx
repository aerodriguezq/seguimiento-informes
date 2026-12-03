import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, FileSpreadsheet, Link2, Upload, X } from 'lucide-react';
import { ListaDesplegable } from '../common/ListaDesplegable';
import { Project } from '../../types';
import { ContratacionError, RegresoGoogle, contratacionRequest, fmtPeriodo, irAPermisoGoogle } from './contratacionShared';
import { useAuth } from '../../auth/AuthContext';
import { leerArchivo } from './contratacionExcel';
import type { PlantillaLeida } from '../../../server/contratacion-plantilla';

interface ImportContratacionModalProps {
  projects: Project[]; // solo los que tienen Contratación activa
  currentProjectId: string;
  regresoGoogle: RegresoGoogle | null; // vuelta de Google tras pedir permiso
  onClose: () => void;
  onImported: (projectId: string) => Promise<void>;
}

type Cambio = { nombre: string; campos: string[] };
interface Plan {
  nuevas: string[];
  completadas: Cambio[];
  cuentasNuevas: number;
  cuentasCompletadas: Cambio[];
  distintos: Cambio[];
  omitidas: string[];
}

const MENSAJES_REGRESO: Record<string, (email: string) => string> = {
  cancelado: () => 'No se dio el permiso para leer hojas. Sin él no se puede importar desde Google Sheets.',
  'otra-cuenta': (email) => `Elegiste otra cuenta de Google. Usa ${email}, la misma con la que iniciaste sesión.`,
};

type Fuente = 'sheets' | 'excel';
const INPUT = 'w-full rounded-lg border border-slate-200 px-2.5 py-2 outline-none focus:border-blue-600';

export const ImportContratacionModal: React.FC<ImportContratacionModalProps> = ({ projects, currentProjectId, regresoGoogle, onClose, onImported }) => {
  const { user } = useAuth();
  const initialProjectId = regresoGoogle?.projectId ?? currentProjectId;
  const [projectId, setProjectId] = useState(projects.some((p) => p.id === initialProjectId) ? initialProjectId : '');
  const [fuente, setFuente] = useState<Fuente>('sheets');
  const [url, setUrl] = useState(regresoGoogle?.url ?? '');
  const [needsGoogle, setNeedsGoogle] = useState(false);
  const [hoja, setHoja] = useState<{ url: string; nombre: string } | null>(null);
  const [fileName, setFileName] = useState('');
  const [periodo, setPeriodo] = useState('');
  const [plantilla, setPlantilla] = useState<PlantillaLeida | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [isDone, setIsDone] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const projectRef = useRef(projectId);
  projectRef.current = projectId;

  const resetLectura = () => {
    setPlantilla(null);
    setPlan(null);
    setFileName('');
    setError('');
    setNeedsGoogle(false);
  };

  // Enlace guardado del proyecto. Si no se puede consultar, se pega a mano.
  useEffect(() => {
    setHoja(null);
    setUrl(regresoGoogle && projectId === regresoGoogle.projectId ? regresoGoogle.url : '');
    if (!projectId) return;
    contratacionRequest<{ url: string; nombre: string } | null>('GET', { kind: 'contratacionHoja', projectId })
      .then((saved) => {
        if (!saved || projectRef.current !== projectId) return;
        setHoja((prev) => prev ?? saved);
        setUrl((prev) => prev || saved.url);
      })
      .catch(() => {});
  }, [projectId]);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setIsBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      if (err instanceof ContratacionError && err.needsGoogle) setNeedsGoogle(true);
      else setError(err instanceof Error && err.message ? err.message : fallback);
    } finally {
      setIsBusy(false);
    }
  };

  const leerHoja = () => {
    resetLectura();
    void run(async () => {
      const data = await contratacionRequest<PlantillaLeida & { url: string; nombre: string }>('POST', {}, {
        kind: 'contratacionHoja',
        data: { projectId: Number(projectId), url: url.trim() },
      });
      setHoja({ url: data.url, nombre: data.nombre });
      setPlantilla(data);
    }, 'No fue posible leer la hoja.');
  };

  // Al volver de Google con el permiso se lee la hoja de una vez; si no lo
  // dio, se explica y puede reintentar.
  useEffect(() => {
    if (!regresoGoogle || !projectId) return;
    if (regresoGoogle.resultado === 'ok') leerHoja();
    else setError(MENSAJES_REGRESO[regresoGoogle.resultado]?.(user.email) ?? 'No fue posible completar el permiso con Google. Intenta de nuevo.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    resetLectura();
    setFileName(file.name);
    void run(async () => {
      try {
        setPlantilla(await leerArchivo(await file.arrayBuffer()));
      } catch {
        throw new Error('No fue posible leer el archivo. Verifica que sea un Excel (.xlsx).');
      }
    }, '');
  };

  const enviar = (dryRun: boolean) => run(async () => {
    if (!plantilla) return;
    const data = await contratacionRequest<Plan>('POST', {}, {
      kind: 'contratacionImport',
      data: { projectId: Number(projectId), periodo, rows: plantilla.filas, dryRun },
    });
    setPlan(data);
    if (dryRun) return;
    setIsDone(true);
    await onImported(projectId);
  }, 'No fue posible importar.');

  const conCuenta = plantilla?.filas.filter((f) => f.cuenta).length ?? 0;
  const puedeRevisar = Boolean(plantilla && plantilla.filas.length > 0 && plantilla.errores.length === 0 && projectId && (conCuenta === 0 || periodo)) && !isBusy;
  const sinCambios = Boolean(plan && plan.nuevas.length + plan.completadas.length + plan.cuentasNuevas + plan.cuentasCompletadas.length === 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Importar personal">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileSpreadsheet className="h-4 w-4 text-blue-600" /> Importar personal
          </h3>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5 text-xs">
          {!isDone && (
            <fieldset disabled={isBusy} className="space-y-4">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Proyecto de destino</span>
                <ListaDesplegable label="Proyecto de destino" value={projectId} onChange={(id) => { setProjectId(id); resetLectura(); }} className={INPUT}
                  opciones={[{ value: '', label: 'Elige un proyecto' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
              </label>

              <div className="flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Fuente">
                {([['sheets', 'Google Sheets'], ['excel', 'Archivo Excel']] as [Fuente, string][]).map(([key, label]) => (
                  <button key={key} type="button" role="tab" aria-selected={fuente === key} onClick={() => { setFuente(key); resetLectura(); }} className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold ${fuente === key ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{label}</button>
                ))}
              </div>

              {fuente === 'sheets' ? (
                <form onSubmit={(e) => { e.preventDefault(); leerHoja(); }} className="space-y-1">
                  <label htmlFor="contratacion-hoja-url" className="font-semibold text-slate-700">Enlace de Google Sheets</label>
                  <div className="flex gap-2">
                    <input id="contratacion-hoja-url" type="url" required value={url} onChange={(e) => { setUrl(e.target.value); resetLectura(); }} placeholder="https://docs.google.com/spreadsheets/d/…" className={INPUT} />
                    <button type="submit" disabled={!projectId || !url.trim()} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      <Link2 className="h-3.5 w-3.5" /> Leer hoja
                    </button>
                  </div>
                  {hoja && hoja.url === url ? (
                    <a href={hoja.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-600 hover:underline">{hoja.nombre || 'Abrir hoja'} <ExternalLink className="h-3 w-3" /></a>
                  ) : (
                    <p className="text-slate-500">Se lee con tu cuenta, {user.email}. El enlace queda guardado para este proyecto.</p>
                  )}
                  {needsGoogle && (
                    <div className="!mt-3 space-y-2 rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-slate-700">
                      <p>Google te pedirá permiso para leer tus hojas con <strong>{user.email}</strong>. Es solo de lectura y al terminar vuelves a esta ventana.</p>
                      <button type="button" onClick={() => irAPermisoGoogle(projectId, url.trim())} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700">Continuar con Google</button>
                    </div>
                  )}
                </form>
              ) : (
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 px-4 py-5 font-semibold text-slate-600 hover:border-blue-500 hover:bg-blue-50/40">
                  <Upload className="h-4 w-4" />
                  <span className="truncate">{fileName || 'Elegir el archivo de seguimiento (.xlsx)'}</span>
                  <input type="file" accept=".xlsx,.xlsm" onChange={handleFile} className="sr-only" />
                </label>
              )}

              {plantilla && (
                <>
                  <p className="text-slate-700"><strong>{plantilla.filas.length}</strong> contratistas leídos, <strong>{conCuenta}</strong> con cuenta de cobro.</p>
                  {conCuenta > 0 && (
                    <label className="block space-y-1">
                      <span className="font-semibold text-slate-700">Mes de las cuentas de cobro</span>
                      <input type="month" value={periodo} onChange={(e) => { setPeriodo(e.target.value); setPlan(null); }} className={INPUT} />
                      <span className="block text-slate-500">La plantilla no trae el mes. A quien no tenga cuenta en ese mes se le crea.</span>
                    </label>
                  )}
                  {plantilla.errores.length > 0 && <MessageList tone="error" title="Corrige esto en la hoja y vuelve a leerla:" items={plantilla.errores} />}
                  {plantilla.avisos.length > 0 && <MessageList tone="warning" title="Para revisar (se importa tal como viene):" items={plantilla.avisos} />}
                </>
              )}
            </fieldset>
          )}

          {plan && <PlanResumen plan={plan} isDone={isDone} sinCambios={sinCambios} periodo={periodo} />}
          {isBusy && <p className="text-slate-500" role="status">Procesando…</p>}
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-700" role="alert">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">{isDone ? 'Cerrar' : 'Cancelar'}</button>
          {!isDone && (
            <button type="button" onClick={() => void enviar(!plan)} disabled={!puedeRevisar || sinCambios} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">
              {plan ? 'Confirmar importación' : 'Revisar cambios'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const describir = (cambios: Cambio[]) => cambios.map((c) => `${c.nombre}: ${c.campos.join(', ')}.`);

const PlanResumen: React.FC<{ plan: Plan; isDone: boolean; sinCambios: boolean; periodo: string }> = ({ plan, isDone, sinCambios, periodo }) => {
  const mes = periodo ? ` de ${fmtPeriodo(periodo)}` : '';
  return (
    <section className="space-y-3" aria-label="Cambios de la importación">
      <div className={`rounded-lg border p-3 ${isDone ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-blue-200 bg-blue-50/50 text-slate-800'}`}>
        <p className="flex items-center gap-1.5 font-bold">
          {isDone && <CheckCircle2 className="h-4 w-4" />}
          {isDone ? 'Importación terminada' : sinCambios ? 'La app ya está al día con la hoja' : 'Esto es lo que se va a guardar'}
        </p>
        {!sinCambios && (
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            <li>{plan.nuevas.length} persona(s) nuevas</li>
            <li>{plan.completadas.length} persona(s) existentes con datos por completar</li>
            <li>{plan.cuentasNuevas} cuenta(s) nuevas{mes}</li>
            <li>{plan.cuentasCompletadas.length} cuenta(s){mes} con datos por completar</li>
          </ul>
        )}
      </div>
      {plan.completadas.length > 0 && <MessageList tone="info" title="Datos de personas que se completan:" items={describir(plan.completadas)} />}
      {plan.cuentasCompletadas.length > 0 && <MessageList tone="info" title="Datos de cuentas que se completan:" items={describir(plan.cuentasCompletadas)} />}
      {plan.distintos.length > 0 && <MessageList tone="warning" title="La hoja dice otra cosa; se conserva lo que está en la app:" items={describir(plan.distintos)} />}
      {plan.omitidas.length > 0 && <MessageList tone="warning" title="No se importan:" items={plan.omitidas} />}
    </section>
  );
};

const TONES = {
  error: 'border-rose-200 bg-rose-50 text-rose-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-slate-200 bg-slate-50 text-slate-700',
};

const MessageList: React.FC<{ tone: keyof typeof TONES; title: string; items: string[] }> = ({ tone, title, items }) => (
  <div className={`rounded-lg border p-3 ${TONES[tone]}`}>
    <p className="flex items-center gap-1.5 font-semibold">{tone !== 'info' && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />} {title}</p>
    <ul className="mt-1.5 max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  </div>
);
