import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, History, Loader2, MessageSquare, Plus, Trash2 } from 'lucide-react';
import { CAMPO_CUENTA_LABEL, contratacionRequest, fmtDate, fmtPeriodo } from './contratacionShared';
import { INPUT } from './contratacionFields';

interface Observacion { id: string; texto: string; autor: string; fecha: string }
interface Cambio { campo: string; antes: string | null; despues: string | null }
interface EntradaHistorial { id: string; accion: string; detalle: string; cambios: Cambio[]; autor: string; fecha: string }
interface Bitacora { observaciones: Observacion[]; historial: EntradaHistorial[] }

const ETIQUETA: Record<string, string> = { periodo: 'Mes de la cuenta', estado: 'Estado', ...CAMPO_CUENTA_LABEL };

const fmtValor = (campo: string, valor: string | null) => {
  if (valor === null) return '—';
  if (campo === 'periodo') return fmtPeriodo(valor);
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? fmtDate(valor) : valor;
};

// "2026-12-04 10:51" → "04/12/2026 10:51"
const fmtMomento = (fecha: string) => `${fmtDate(fecha.slice(0, 10))} ${fecha.slice(11)}`;

const ACCION: Record<string, string> = {
  creada: 'Creó la cuenta',
  editada: 'Editó la cuenta',
  observacion: 'Agregó una observación',
  observacion_eliminada: 'Eliminó una observación',
};

const Entrada: React.FC<{ entrada: EntradaHistorial }> = ({ entrada }) => {
  const esObservacion = entrada.accion === 'observacion' || entrada.accion === 'observacion_eliminada';
  const titulo = ACCION[entrada.accion] ?? entrada.detalle;
  return (
    <li className="relative border-l border-blue-100 pb-3 pl-4 last:pb-0">
      <span aria-hidden="true" className="absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full bg-[#1e90ff]" />
      <p className="text-[11px] text-slate-500">{fmtMomento(entrada.fecha)}{entrada.autor ? ` · ${entrada.autor}` : ''}</p>
      <p className="text-xs font-semibold text-slate-700">
        {titulo}{ACCION[entrada.accion] && !esObservacion && entrada.detalle ? ` (${entrada.detalle.toLowerCase()})` : ''}
      </p>
      {esObservacion && <p className={`whitespace-pre-wrap text-xs text-slate-600 ${entrada.accion === 'observacion_eliminada' ? 'line-through' : ''}`}>«{entrada.detalle}»</p>}
      {entrada.cambios.length > 0 && (
        <ul className="mt-0.5 space-y-0.5 text-xs text-slate-600">
          {entrada.cambios.map((cambio) => (
            <li key={cambio.campo}>
              <span className="text-slate-500">{ETIQUETA[cambio.campo] ?? cambio.campo}:</span>{' '}
              {entrada.accion === 'creada' ? fmtValor(cambio.campo, cambio.despues) : <>{fmtValor(cambio.campo, cambio.antes)} → <strong className="font-semibold">{fmtValor(cambio.campo, cambio.despues)}</strong></>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
};

interface BitacoraCuentaProps {
  cuentaId: string;
  mes: string;
  canEdit: boolean;
  canDelete: boolean; // solo administradores eliminan observaciones
  version: string; // cambia cuando se guarda la cuenta: recarga el historial
  onObservacion: () => void; // la tabla muestra las observaciones
}

// Observaciones de la cuenta (varias, con autor y fecha) y su historial de
// cambios.
export const BitacoraCuenta: React.FC<BitacoraCuentaProps> = ({ cuentaId, mes, canEdit, canDelete, version, onObservacion }) => {
  const [bitacora, setBitacora] = useState<Bitacora | null>(null);
  const [error, setError] = useState('');
  const [texto, setTexto] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [verHistorial, setVerHistorial] = useState(false);
  const vivo = useRef(true);
  useEffect(() => () => { vivo.current = false; }, []);

  const cargar = useCallback(async () => {
    try {
      const data = await contratacionRequest<Bitacora>('GET', { kind: 'contratacionHistorial', cuentaId });
      if (vivo.current) { setBitacora(data); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible cargar las observaciones.');
    }
  }, [cuentaId]);

  useEffect(() => { void cargar(); }, [cargar, version]);
  // Los documentos también dejan huella: al abrir el historial se trae de nuevo.
  useEffect(() => { if (verHistorial) void cargar(); }, [verHistorial, cargar]);

  const cambiar = async (accion: () => Promise<Bitacora>) => {
    setGuardando(true);
    setError('');
    try {
      const data = await accion();
      if (!vivo.current) return;
      setBitacora(data);
      onObservacion();
      return true;
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible guardar la observación.');
      return false;
    } finally {
      if (vivo.current) setGuardando(false);
    }
  };

  const agregar = async () => {
    if (!texto.trim() || guardando) return;
    const ok = await cambiar(() => contratacionRequest<Bitacora>('POST', {}, { kind: 'contratacionObservacion', data: { cuentaId: Number(cuentaId), texto } }));
    if (ok) setTexto('');
  };

  const eliminar = (obs: Observacion) => {
    if (!window.confirm('¿Eliminar esta observación? Quedará registrada en el historial.')) return;
    void cambiar(() => contratacionRequest<Bitacora>('DELETE', { kind: 'contratacionObservacion', id: obs.id }));
  };

  const observaciones = bitacora?.observaciones ?? [];

  return (
    <>
      <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Observaciones de la cuenta de ${mes}`}>
        <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1a7fe0]">
          <MessageSquare className="h-4 w-4" /> Observaciones{observaciones.length > 0 ? ` (${observaciones.length})` : ''}
        </h5>
        {bitacora === null && !error && <p className="mt-2 text-xs text-slate-500">Cargando…</p>}
        {bitacora !== null && observaciones.length === 0 && <p className="mt-1.5 text-xs text-slate-500">Sin observaciones.</p>}
        {observaciones.length > 0 && (
          <ul className="mt-2 space-y-1.5" aria-label="Lista de observaciones">
            {observaciones.map((obs) => (
              <li key={obs.id} className="group rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="whitespace-pre-wrap text-xs text-slate-700">{obs.texto}</p>
                  {canDelete && (
                    <button type="button" onClick={() => eliminar(obs)} disabled={guardando} aria-label={`Eliminar observación del ${fmtMomento(obs.fecha)}`} title="Eliminar" className="shrink-0 text-slate-400 hover:text-rose-600 disabled:opacity-50">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">{obs.autor || 'Registro anterior'} · {fmtMomento(obs.fecha)}</p>
              </li>
            ))}
          </ul>
        )}
        {canEdit && bitacora !== null && (
          <form className="mt-2 flex flex-col gap-1.5 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void agregar(); }}>
            <textarea
              rows={2}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void agregar(); } }}
              maxLength={2000}
              placeholder="Escribe una observación…"
              aria-label={`Nueva observación de la cuenta de ${mes}`}
              disabled={guardando}
              className={`${INPUT} flex-1 text-xs!`}
            />
            <button type="submit" disabled={guardando || !texto.trim()} className="inline-flex shrink-0 items-center justify-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-[11px]! font-bold! text-white hover:bg-blue-700 disabled:opacity-50">
              {guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Agregar observación
            </button>
          </form>
        )}
        {error && <p className="mt-2 text-xs text-rose-700" role="alert">{error}</p>}
      </section>

      <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Historial de la cuenta de ${mes}`}>
        <button type="button" onClick={() => setVerHistorial((v) => !v)} aria-expanded={verHistorial} className="inline-flex items-center gap-1.5 text-[13px]! font-semibold! text-[#1a7fe0]">
          {verHistorial ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <History className="h-4 w-4" /> Historial de cambios{bitacora ? ` (${bitacora.historial.length})` : ''}
        </button>
        {verHistorial && bitacora && (
          bitacora.historial.length === 0
            ? <p className="mt-2 text-xs text-slate-500">Aún no hay cambios registrados.</p>
            : <ol className="mt-2.5 max-h-80 overflow-y-auto pl-2" aria-label="Historial de cambios">
                {bitacora.historial.map((entrada) => <Entrada key={entrada.id} entrada={entrada} />)}
              </ol>
        )}
      </section>
    </>
  );
};
