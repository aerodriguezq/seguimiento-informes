import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, History, Trash2 } from 'lucide-react';
import { contratacionRequest, fmtDate } from './contratacionShared';

interface Cambio { campo: string; antes: string | null; despues: string | null }
interface EntradaHistorial { id: string; detalle: string; cambios: Cambio[]; autor: string; fecha: string }

const ETIQUETA: Record<string, string> = {
  fechaInicio: 'Fecha de inicio',
  fechaFin: 'Fecha de fin',
  fechaLiquidacion: 'Liquidación anticipada',
  motivoLiquidacion: 'Motivo de la liquidación anticipada',
  carpetaDrive: 'Carpeta de Drive',
};

const fmtValor = (campo: string, valor: string | null) => {
  if (valor === null) return '—';
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? fmtDate(valor) : valor;
};

// "2026-12-04 10:51" → "04/12/2026 10:51"
const fmtMomento = (fecha: string) => `${fmtDate(fecha.slice(0, 10))} ${fecha.slice(11)}`;

const Entrada: React.FC<{ entrada: EntradaHistorial; canDelete: boolean; onDelete: () => void }> = ({ entrada, canDelete, onDelete }) => (
  <li className="relative border-l border-blue-100 pb-3 pl-4 last:pb-0">
    <span aria-hidden="true" className="absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full bg-[#1e90ff]" />
    <div className="flex items-start justify-between gap-2">
      <p className="text-[11px] text-slate-500">{fmtMomento(entrada.fecha)}{entrada.autor ? ` · ${entrada.autor}` : ''}</p>
      {canDelete && (
        <button type="button" onClick={onDelete} aria-label="Eliminar esta entrada del historial" className="shrink-0 text-slate-300 hover:text-rose-600">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
    {entrada.detalle && <p className="text-xs font-semibold text-slate-700">{entrada.detalle}</p>}
    {entrada.cambios.length > 0 && (
      <ul className="mt-0.5 space-y-0.5 text-xs text-slate-600">
        {entrada.cambios.map((cambio) => (
          <li key={cambio.campo}>
            <span className="text-slate-500">{ETIQUETA[cambio.campo] ?? cambio.campo}:</span>{' '}
            {cambio.antes === null ? fmtValor(cambio.campo, cambio.despues) : <>{fmtValor(cambio.campo, cambio.antes)} → <strong className="font-semibold">{fmtValor(cambio.campo, cambio.despues)}</strong></>}
          </li>
        ))}
      </ul>
    )}
  </li>
);

interface HistorialContratoProps {
  contratistaId: string;
  version: string; // cambia cuando cambian las fechas del contrato: recarga el historial
  canDelete: boolean; // solo administradores
}

// Historial de prórrogas, ajustes de fecha de inicio y terminaciones
// anticipadas del contrato de un contratista.
export const HistorialContrato: React.FC<HistorialContratoProps> = ({ contratistaId, version, canDelete }) => {
  const [historial, setHistorial] = useState<EntradaHistorial[] | null>(null);
  const [error, setError] = useState('');
  const [verHistorial, setVerHistorial] = useState(false);
  const vivo = useRef(true);
  useEffect(() => () => { vivo.current = false; }, []);

  const cargar = useCallback(async () => {
    try {
      const data = await contratacionRequest<EntradaHistorial[]>('GET', { kind: 'contratistaHistorial', contratistaId });
      if (vivo.current) { setHistorial(data); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible cargar el historial.');
    }
  }, [contratistaId]);

  useEffect(() => { void cargar(); }, [cargar, version]);
  useEffect(() => { if (verHistorial) void cargar(); }, [verHistorial, cargar]);

  const eliminar = async (id: string) => {
    if (!window.confirm('¿Eliminar esta entrada del historial? Esta acción no se puede deshacer.')) return;
    try {
      const data = await contratacionRequest<EntradaHistorial[]>('DELETE', { kind: 'contratistaHistorial', id });
      if (vivo.current) { setHistorial(data); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible eliminar la entrada.');
    }
  };

  return (
    <section className="col-span-full" aria-label="Historial de prórrogas y cambios de fecha">
      <button type="button" onClick={() => setVerHistorial((v) => !v)} aria-expanded={verHistorial} className="inline-flex items-center gap-1.5 text-xs! font-semibold! text-[#1a7fe0]">
        {verHistorial ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        <History className="h-4 w-4" /> Historial de prórrogas y cambios{historial ? ` (${historial.length})` : ''}
      </button>
      {error && <p className="mt-2 text-xs text-rose-700" role="alert">{error}</p>}
      {verHistorial && historial && (
        historial.length === 0
          ? <p className="mt-2 text-xs text-slate-500">Aún no hay cambios registrados en las fechas del contrato.</p>
          : <ol className="mt-2.5 max-h-80 overflow-y-auto pl-2" aria-label="Historial de cambios de fechas">
              {historial.map((entrada) => <Entrada key={entrada.id} entrada={entrada} canDelete={canDelete} onDelete={() => void eliminar(entrada.id)} />)}
            </ol>
      )}
    </section>
  );
};
