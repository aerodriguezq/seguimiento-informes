import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, Trash2 } from 'lucide-react';
import { contratacionRequest, fmtDate } from './contratacionShared';

interface ObservacionCuenta { id: string; texto: string; autor: string; fecha: string }
interface Bitacora { observaciones: ObservacionCuenta[] }

// "2026-12-04 10:51" → "04/12/2026 10:51"
const fmtMomento = (fecha: string) => `${fmtDate(fecha.slice(0, 10))} ${fecha.slice(11)}`;

interface ObservacionesCuentaProps {
  cuentaId: string;
  mes: string;
  version: string; // cambia cuando cambia la cuenta: recarga la lista
  canEdit: boolean;
  canDelete: boolean; // solo administradores
  onChanged: () => Promise<void>; // refresca la cuenta (columna Observaciones / Excel)
}

// Observaciones generales de la cuenta de cobro -- aparte del motivo de cada
// devolución. Quedan guardadas con autor y fecha, y se unen en
// cuentas_cobro.observaciones (columna de la tabla y de la plantilla Excel).
export const ObservacionesCuenta: React.FC<ObservacionesCuentaProps> = ({ cuentaId, mes, version, canEdit, canDelete, onChanged }) => {
  const [observaciones, setObservaciones] = useState<ObservacionCuenta[] | null>(null);
  const [texto, setTexto] = useState('');
  const [agregando, setAgregando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const vivo = useRef(true);
  useEffect(() => () => { vivo.current = false; }, []);

  const cargar = useCallback(async () => {
    try {
      const data = await contratacionRequest<Bitacora>('GET', { kind: 'contratacionHistorial', cuentaId });
      if (vivo.current) { setObservaciones(data.observaciones); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible cargar las observaciones.');
    }
  }, [cuentaId]);

  useEffect(() => { void cargar(); }, [cargar, version]);

  const agregar = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!texto.trim()) { setError('Escribe la observación.'); return; }
    setGuardando(true);
    setError('');
    try {
      const data = await contratacionRequest<Bitacora>('POST', {}, { kind: 'contratacionObservacion', data: { cuentaId, texto } });
      if (vivo.current) { setObservaciones(data.observaciones); setTexto(''); setAgregando(false); }
      await onChanged();
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible guardar la observación.');
    } finally {
      if (vivo.current) setGuardando(false);
    }
  };

  const eliminar = async (id: string) => {
    if (!window.confirm('¿Eliminar esta observación? Esta acción no se puede deshacer.')) return;
    try {
      const data = await contratacionRequest<Bitacora>('DELETE', { kind: 'contratacionObservacion', id });
      if (vivo.current) { setObservaciones(data.observaciones); setError(''); }
      await onChanged();
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible eliminar la observación.');
    }
  };

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Observaciones generales de la cuenta de ${mes}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1a7fe0]">
          <MessageSquarePlus className="h-4 w-4" /> Observaciones{observaciones && observaciones.length > 0 ? ` (${observaciones.length})` : ''}
        </h5>
        {canEdit && !agregando && (
          <button type="button" onClick={() => { setError(''); setAgregando(true); }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50">
            <MessageSquarePlus className="h-3.5 w-3.5" /> Agregar observación
          </button>
        )}
      </div>

      {observaciones && observaciones.length === 0 && !agregando && <p className="mt-1.5 text-xs text-slate-500">Esta cuenta no tiene observaciones generales.</p>}

      {observaciones && observaciones.length > 0 && (
        <ul className="mt-2 space-y-2" aria-label="Lista de observaciones">
          {observaciones.map((o) => (
            <li key={o.id} className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[11px] text-slate-500">{fmtMomento(o.fecha)}{o.autor ? ` · ${o.autor}` : ''}</p>
                {canDelete && (
                  <button type="button" onClick={() => void eliminar(o.id)} aria-label="Eliminar esta observación" title="Eliminar" className="shrink-0 text-slate-400 hover:text-rose-600">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-0.5 whitespace-pre-wrap text-slate-700">«{o.texto}»</p>
            </li>
          ))}
        </ul>
      )}

      {agregando && (
        <form onSubmit={agregar} className="mt-2 space-y-2 rounded-md border border-blue-200 bg-blue-50/40 p-3">
          <textarea
            rows={2}
            autoFocus
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            disabled={guardando}
            placeholder="Observación general sobre esta cuenta de cobro…"
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-600 disabled:bg-slate-50"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setAgregando(false); setTexto(''); setError(''); }} disabled={guardando} className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50">Cancelar</button>
            <button type="submit" disabled={guardando} className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px]! font-bold! text-white hover:bg-blue-700 disabled:opacity-50">Guardar observación</button>
          </div>
        </form>
      )}
      {error && <p className="mt-2 text-xs text-rose-700" role="alert">{error}</p>}
    </section>
  );
};
