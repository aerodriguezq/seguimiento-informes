import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, History } from 'lucide-react';
import { CAMPO_CUENTA_LABEL, contratacionRequest, fmtDate, fmtPeriodo } from './contratacionShared';

interface Cambio { campo: string; antes: string | null; despues: string | null }
interface EntradaHistorial { id: string; accion: string; detalle: string; cambios: Cambio[]; autor: string; fecha: string }
interface Bitacora { historial: EntradaHistorial[] }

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
  devolucion: 'Registró una devolución',
  devolucion_eliminada: 'Eliminó una devolución',
  observacion: 'Agregó una observación',
  observacion_eliminada: 'Eliminó una observación',
};

// Las que traen un texto propio (motivo u observación) lo muestran aparte.
const CON_TEXTO = ['devolucion', 'devolucion_eliminada', 'observacion', 'observacion_eliminada'];

const Entrada: React.FC<{ entrada: EntradaHistorial }> = ({ entrada }) => {
  const esObservacion = CON_TEXTO.includes(entrada.accion);
  const titulo = ACCION[entrada.accion] ?? entrada.detalle;
  return (
    <li className="relative border-l border-blue-100 pb-3 pl-4 last:pb-0">
      <span aria-hidden="true" className="absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full bg-[#1e90ff]" />
      <p className="text-[11px] text-slate-500">{fmtMomento(entrada.fecha)}{entrada.autor ? ` · ${entrada.autor}` : ''}</p>
      <p className="text-xs font-semibold text-slate-700">
        {titulo}{ACCION[entrada.accion] && !esObservacion && entrada.detalle ? ` (${entrada.detalle.toLowerCase()})` : ''}
      </p>
      {esObservacion && <p className={`whitespace-pre-wrap text-xs text-slate-600 ${entrada.accion.endsWith('_eliminada') ? 'line-through' : ''}`}>«{entrada.detalle}»</p>}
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
  version: string; // cambia cuando cambia la cuenta: recarga el historial
}

// Historial de cambios de la cuenta: quién hizo qué y cuándo.
export const BitacoraCuenta: React.FC<BitacoraCuentaProps> = ({ cuentaId, mes, version }) => {
  const [bitacora, setBitacora] = useState<Bitacora | null>(null);
  const [error, setError] = useState('');
  const [verHistorial, setVerHistorial] = useState(false);
  const vivo = useRef(true);
  useEffect(() => () => { vivo.current = false; }, []);

  const cargar = useCallback(async () => {
    try {
      const data = await contratacionRequest<Bitacora>('GET', { kind: 'contratacionHistorial', cuentaId });
      if (vivo.current) { setBitacora(data); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible cargar el historial.');
    }
  }, [cuentaId]);

  useEffect(() => { void cargar(); }, [cargar, version]);
  // Los documentos también dejan huella: al abrir el historial se trae de nuevo.
  useEffect(() => { if (verHistorial) void cargar(); }, [verHistorial, cargar]);

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Historial de la cuenta de ${mes}`}>
      <button type="button" onClick={() => setVerHistorial((v) => !v)} aria-expanded={verHistorial} className="inline-flex items-center gap-1.5 text-[13px]! font-semibold! text-[#1a7fe0]">
        {verHistorial ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        <History className="h-4 w-4" /> Historial de cambios{bitacora ? ` (${bitacora.historial.length})` : ''}
      </button>
      {error && <p className="mt-2 text-xs text-rose-700" role="alert">{error}</p>}
      {verHistorial && bitacora && (
        bitacora.historial.length === 0
          ? <p className="mt-2 text-xs text-slate-500">Aún no hay cambios registrados.</p>
          : <ol className="mt-2.5 max-h-80 overflow-y-auto pl-2" aria-label="Historial de cambios">
              {bitacora.historial.map((entrada) => <Entrada key={entrada.id} entrada={entrada} />)}
            </ol>
      )}
    </section>
  );
};
