import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, MessageSquarePlus, Trash2 } from 'lucide-react';
import { DOCUMENTOS_CONTRATACION, contratacionRequest, fmtMomento } from './contratacionShared';

interface DocumentoObservado { key: string; label: string; nota: string; subsanacion?: string }

export interface ObservacionContrato {
  id: string;
  texto: string;
  documentos: DocumentoObservado[];
  autor: string;
  fecha: string;
  subsanacionTexto: string | null;
  subsanacionAutor: string;
  subsanadaEn: string | null;
}

interface SubsanarFormProps {
  observacion: ObservacionContrato;
  onSubsanada: (data: ObservacionContrato[]) => void;
  onCancelar: () => void;
}

// Formulario inline para registrar la subsanación de una observación
// pendiente: muestra la observación general y la nota de cada documento
// señalado, y recibe la subsanación general y una por documento.
const SubsanarForm: React.FC<SubsanarFormProps> = ({ observacion, onSubsanada, onCancelar }) => {
  const [texto, setTexto] = useState('');
  const [porDocumento, setPorDocumento] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const conDocumentos = observacion.documentos.length > 0;

  const enviar = async (event: React.FormEvent) => {
    event.preventDefault();
    const documentos = observacion.documentos.map((doc) => ({ key: doc.key, subsanacion: (porDocumento[doc.key] ?? '').trim() }));
    if (!texto.trim() && !documentos.some((doc) => doc.subsanacion)) { setError('Describe qué se corrigió.'); return; }
    setEnviando(true);
    setError('');
    try {
      const data = await contratacionRequest<ObservacionContrato[]>('PATCH', {}, { kind: 'contratistaObservacion', data: { observacionId: observacion.id, subsanacion: texto, documentos } });
      onSubsanada(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No fue posible guardar la subsanación.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form onSubmit={enviar} className="mt-2 space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-2" aria-label="Registrar subsanación">
      <div>
        <p className="text-[11px] font-semibold text-slate-600">Observación general</p>
        <p className="whitespace-pre-wrap text-xs text-slate-700">«{observacion.texto}»</p>
        <textarea
          rows={2}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          disabled={enviando}
          aria-label="Subsanación general"
          placeholder={conDocumentos ? 'Subsanación general (opcional si subsanas cada documento abajo)…' : '¿Qué se corrigió o aportó para subsanar esta observación?'}
          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-600 disabled:bg-slate-50"
        />
      </div>
      {conDocumentos && (
        <div>
          <p className="text-[11px] font-semibold text-slate-600">Por documento</p>
          <ul className="mt-1 space-y-1.5">
            {observacion.documentos.map((doc) => (
              <li key={doc.key} className="rounded-md border border-amber-200 bg-white p-1.5">
                <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800"><AlertTriangle className="h-3 w-3" /> {doc.label}</p>
                <p className="pl-4 text-[11px] text-slate-600">{doc.nota ? `Nota: ${doc.nota}` : 'Sin nota'}</p>
                <input
                  value={porDocumento[doc.key] ?? ''}
                  onChange={(e) => setPorDocumento((prev) => ({ ...prev, [doc.key]: e.target.value }))}
                  disabled={enviando}
                  aria-label={`Subsanación de ${doc.label}`}
                  placeholder="¿Qué se corrigió en este documento?"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-blue-600 disabled:bg-slate-50"
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="text-[11px] text-rose-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={enviando} className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
          Marcar como subsanada
        </button>
        <button type="button" onClick={onCancelar} disabled={enviando} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">Cancelar</button>
      </div>
    </form>
  );
};

interface EntradaProps {
  observacion: ObservacionContrato;
  canEdit: boolean;
  canDelete: boolean;
  onSubsanada: (data: ObservacionContrato[]) => void;
  onEliminar: () => void;
}

const Entrada: React.FC<EntradaProps> = ({ observacion: o, canEdit, canDelete, onSubsanada, onEliminar }) => {
  const [subsanando, setSubsanando] = useState(false);
  const pendiente = !o.subsanadaEn;

  return (
    <li className="rounded-lg border border-slate-200 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] text-slate-500">{fmtMomento(o.fecha)}{o.autor ? ` · ${o.autor}` : ''}</p>
          <p className="whitespace-pre-wrap text-xs text-slate-700">«{o.texto}»</p>
        </div>
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${pendiente ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
          {pendiente ? 'Pendiente' : 'Subsanada'}
        </span>
      </div>

      {o.documentos.length > 0 && (
        <ul className="mt-1.5 space-y-1 border-l-2 border-amber-200 pl-2" aria-label="Documentos señalados">
          {o.documentos.map((doc) => (
            <li key={doc.key} className="text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1 font-semibold text-amber-800"><AlertTriangle className="h-3 w-3" /> {doc.label}</span>
              <span className="block pl-4 text-slate-600">{doc.nota ? `Nota: ${doc.nota}` : <span className="text-slate-400">Sin nota</span>}</span>
              {doc.subsanacion && <span className="block pl-4 text-emerald-800">Subsanado: {doc.subsanacion}</span>}
            </li>
          ))}
        </ul>
      )}

      {!pendiente && (
        <div className="mt-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2">
          <p className="text-[11px] text-emerald-800">{fmtMomento(o.subsanadaEn!)}{o.subsanacionAutor ? ` · ${o.subsanacionAutor}` : ''}</p>
          {o.subsanacionTexto
            ? <p className="whitespace-pre-wrap text-xs text-emerald-900">«{o.subsanacionTexto}»</p>
            : <p className="text-xs text-emerald-900">Subsanada documento por documento (arriba).</p>}
        </div>
      )}

      <div className="mt-1.5 flex items-center gap-3">
        {pendiente && canEdit && !subsanando && (
          <button type="button" onClick={() => setSubsanando(true)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" /> Registrar subsanación
          </button>
        )}
        {canDelete && (
          <button type="button" onClick={onEliminar} className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-rose-600">
            <Trash2 className="h-3.5 w-3.5" /> Eliminar
          </button>
        )}
      </div>
      {pendiente && canEdit && subsanando && <SubsanarForm observacion={o} onCancelar={() => setSubsanando(false)} onSubsanada={(data) => { setSubsanando(false); onSubsanada(data); }} />}
    </li>
  );
};

interface NuevaObservacionFormProps {
  onCreada: (data: ObservacionContrato[]) => void;
  onCancelar: () => void;
  contratistaId: string;
}

// Al crear, se puede marcar cuáles documentos del checklist tiene la
// observación, con una nota propia por cada uno.
const NuevaObservacionForm: React.FC<NuevaObservacionFormProps> = ({ onCreada, onCancelar, contratistaId }) => {
  const [texto, setTexto] = useState('');
  const [notas, setNotas] = useState<Partial<Record<string, string>>>({});
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');

  const marcados = DOCUMENTOS_CONTRATACION.filter((punto) => punto.key in notas);
  const alternar = (key: string, label: string) => {
    setNotas((prev) => {
      const next = { ...prev };
      if (key in next) delete next[key]; else next[key] = '';
      return next;
    });
    void label;
  };

  const enviar = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!texto.trim()) { setError('Escribe la observación.'); return; }
    setEnviando(true);
    setError('');
    try {
      const documentos = marcados.map((punto) => ({ key: punto.key, label: punto.label, nota: notas[punto.key] ?? '' }));
      const data = await contratacionRequest<ObservacionContrato[]>('POST', {}, { kind: 'contratistaObservacion', data: { contratistaId, texto, documentos } });
      onCreada(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No fue posible guardar la observación.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form onSubmit={enviar} className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-2.5">
      <textarea
        rows={2}
        autoFocus
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        disabled={enviando}
        placeholder="Describe la observación…"
        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-600 disabled:bg-slate-50"
      />
      <div>
        <p className="text-[11px] font-semibold text-slate-600">Documentos a los que se refiere (opcional)</p>
        <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto pr-1">
          {DOCUMENTOS_CONTRATACION.map((punto) => (
            <li key={punto.key}>
              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={punto.key in notas} disabled={enviando} onChange={() => alternar(punto.key, punto.label)} className="mt-0.5 h-3.5 w-3.5 accent-amber-600" />
                <span className="min-w-0 flex-1">
                  {punto.label}
                  {punto.key in notas && (
                    <input
                      value={notas[punto.key] ?? ''}
                      onChange={(e) => setNotas((prev) => ({ ...prev, [punto.key]: e.target.value }))}
                      disabled={enviando}
                      placeholder="Nota para este documento…"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-blue-600"
                    />
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      {error && <p className="text-[11px] text-rose-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={enviando} className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-blue-700 disabled:opacity-50">Guardar observación</button>
        <button type="button" onClick={onCancelar} disabled={enviando} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">Cancelar</button>
      </div>
    </form>
  );
};

interface ObservacionesContratistaProps {
  contratistaId: string;
  canEdit: boolean;
  canDelete: boolean; // solo administradores
  onChanged: () => Promise<void>; // refresca la campana y el semáforo
}

// Observaciones sobre el proceso de contratación de la persona: cada una
// puede señalar puntos del checklist de documentos (con su nota) y luego
// recibir su subsanación. Independiente del historial de fechas del contrato.
export const ObservacionesContratista: React.FC<ObservacionesContratistaProps> = ({ contratistaId, canEdit, canDelete, onChanged }) => {
  const [observaciones, setObservaciones] = useState<ObservacionContrato[] | null>(null);
  const [error, setError] = useState('');
  const [agregando, setAgregando] = useState(false);
  const vivo = useRef(true);
  useEffect(() => () => { vivo.current = false; }, []);

  const cargar = useCallback(async () => {
    try {
      const data = await contratacionRequest<ObservacionContrato[]>('GET', { kind: 'contratistaObservacion', contratistaId });
      if (vivo.current) { setObservaciones(data); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible cargar las observaciones.');
    }
  }, [contratistaId]);

  useEffect(() => { void cargar(); }, [cargar]);

  const actualizar = (data: ObservacionContrato[]) => { setObservaciones(data); void onChanged(); };

  const eliminar = async (id: string) => {
    if (!window.confirm('¿Eliminar esta observación? Esta acción no se puede deshacer.')) return;
    try {
      const data = await contratacionRequest<ObservacionContrato[]>('DELETE', { kind: 'contratistaObservacion', id });
      if (vivo.current) { actualizar(data); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible eliminar la observación.');
    }
  };

  const pendientes = observaciones?.filter((o) => !o.subsanadaEn).length ?? 0;

  return (
    <section className="space-y-2.5" aria-label="Observaciones y subsanaciones">
      <div className="flex items-center justify-between">
        <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Observaciones</h4>
        <div className="flex items-center gap-2">
          {observaciones && observaciones.length > 0 && (
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${pendientes === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
              {pendientes === 0 ? 'Todas subsanadas' : `${pendientes} pendiente${pendientes === 1 ? '' : 's'}`}
            </span>
          )}
          {canEdit && !agregando && (
            <button type="button" onClick={() => setAgregando(true)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
              <MessageSquarePlus className="h-3 w-3" /> Agregar observación
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-xs text-rose-700" role="alert">{error}</p>}
      {agregando && (
        <NuevaObservacionForm
          contratistaId={contratistaId}
          onCancelar={() => setAgregando(false)}
          onCreada={(data) => { actualizar(data); setAgregando(false); }}
        />
      )}

      {observaciones && (
        observaciones.length === 0
          ? <p className="text-xs text-slate-500">Aún no hay observaciones registradas.</p>
          : <ul className="space-y-2">
              {observaciones.map((o) => (
                <Entrada key={o.id} observacion={o} canEdit={canEdit} canDelete={canDelete} onSubsanada={actualizar} onEliminar={() => void eliminar(o.id)} />
              ))}
            </ul>
      )}
    </section>
  );
};
