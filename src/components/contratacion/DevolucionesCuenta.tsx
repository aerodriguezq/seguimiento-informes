import React, { useState } from 'react';
import { AlertTriangle, Check, CornerDownLeft, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import { CuentaCobro, Devolucion, contratacionRequest, fmtDate, todayIso } from './contratacionShared';
import { DateInput, INPUT } from './contratacionFields';

// Antes de aprobarla, una cuenta recibida se puede devolver.
const SE_PUEDE_DEVOLVER = ['Recibida', 'En revisión', 'Devuelta con observaciones', 'Corregida / recibida de nuevo'];

type Edicion =
  | { tipo: 'nueva'; fecha: string; motivo: string }
  | { tipo: 'corregida'; fecha: string }
  | { tipo: 'editar'; fecha: string; motivo: string; corregida: string };

const BOTON_PRIMARIO = 'inline-flex items-center gap-1 rounded-md bg-rose-600 px-3 py-1.5 text-[11px]! font-bold! text-white hover:bg-rose-700 disabled:opacity-50';
const BOTON = 'inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50 disabled:opacity-50';

interface DevolucionesCuentaProps {
  cuenta: Pick<CuentaCobro, 'id' | 'estado' | 'fechaRecepcion' | 'devoluciones'>;
  mes: string;
  canEdit: boolean;
  canDelete: boolean; // solo administradores
  onChanged: () => Promise<void>;
}

// Las devoluciones de la cuenta, en orden. Se registran aquí, una por una:
// nueva devolución (fecha y motivo) y, cuando vuelve, su recepción corregida.
// Las anteriores quedan como se registraron.
export const DevolucionesCuenta: React.FC<DevolucionesCuentaProps> = ({ cuenta, mes, canEdit, canDelete, onChanged }) => {
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const devoluciones = cuenta.devoluciones;
  const ultima = devoluciones.at(-1) ?? null;
  const abierta = ultima && !ultima.fechaRecepcionCorregida ? ultima : null;

  // Por qué no se puede devolver ahora (vacío = sí se puede).
  const impedimento = !SE_PUEDE_DEVOLVER.includes(cuenta.estado)
    ? (cuenta.estado === 'Pendiente por radicar' ? 'Para devolverla, primero registra la recepción de la cuenta.' : `La cuenta ya está "${cuenta.estado}".`)
    : !cuenta.fechaRecepcion ? 'Para devolverla, primero registra la fecha de recepción de la cuenta.'
    : abierta ? `La devolución No. ${abierta.numero} aún no vuelve corregida.` : '';

  const enviar = async (method: 'POST' | 'PATCH' | 'DELETE', datos: Record<string, unknown>) => {
    setGuardando(true);
    setError('');
    try {
      if (method === 'DELETE') await contratacionRequest('DELETE', { kind: 'contratacionDevolucion', cuentaId: cuenta.id, numero: String(datos.numero) });
      else await contratacionRequest(method, {}, { kind: 'contratacionDevolucion', data: { cuentaId: Number(cuenta.id), ...datos } });
      await onChanged();
      setEdicion(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No fue posible guardar la devolución.');
    } finally {
      setGuardando(false);
    }
  };

  const guardar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edicion) return;
    if (edicion.tipo === 'nueva') void enviar('POST', { fechaDevolucion: edicion.fecha, motivo: edicion.motivo });
    else if (edicion.tipo === 'corregida' && ultima) void enviar('PATCH', { numero: ultima.numero, fechaRecepcionCorregida: edicion.fecha });
    else if (edicion.tipo === 'editar' && ultima) void enviar('PATCH', { numero: ultima.numero, fechaDevolucion: edicion.fecha, motivo: edicion.motivo, fechaRecepcionCorregida: edicion.corregida });
  };

  const eliminar = (d: Devolucion) => {
    if (!window.confirm(`¿Eliminar la devolución No. ${d.numero}? Quedará registrada en el historial.`)) return;
    void enviar('DELETE', { numero: d.numero });
  };

  const formularioDe = (d: Devolucion | null) => {
    if (!edicion) return null;
    if (d === null && edicion.tipo !== 'nueva') return null;
    if (d !== null && (edicion.tipo === 'nueva' || d.numero !== ultima?.numero)) return null;
    return (
      <form onSubmit={guardar} className="mt-2 space-y-2 rounded-md border border-rose-200 bg-white p-3" aria-label={edicion.tipo === 'nueva' ? 'Nueva devolución' : edicion.tipo === 'corregida' ? 'Recepción corregida' : 'Editar devolución'}>
        <fieldset disabled={guardando} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {edicion.tipo !== 'corregida' && (
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">Fecha de devolución *</span>
              <DateInput value={edicion.fecha} required onChange={(fecha) => setEdicion({ ...edicion, fecha })} />
            </label>
          )}
          {edicion.tipo === 'corregida' && (
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">Fecha de recepción corregida *</span>
              <DateInput value={edicion.fecha} required autoFocus onChange={(fecha) => setEdicion({ ...edicion, fecha })} />
            </label>
          )}
          {edicion.tipo === 'editar' && (
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">Fecha de recepción corregida</span>
              <DateInput value={edicion.corregida} onChange={(corregida) => setEdicion({ ...edicion, corregida })} />
            </label>
          )}
          {edicion.tipo !== 'corregida' && (
            <label className="block space-y-1 sm:col-span-3">
              <span className="text-[11px] font-semibold text-slate-600">Motivo de la devolución *</span>
              <textarea rows={2} required autoFocus value={edicion.motivo} onChange={(e) => setEdicion({ ...edicion, motivo: e.target.value })} className={`${INPUT} text-xs!`} placeholder="¿Qué debe corregir?" />
            </label>
          )}
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => { setEdicion(null); setError(''); }} className={BOTON}>Cancelar</button>
          <button type="submit" disabled={guardando} className={BOTON_PRIMARIO}>
            {edicion.tipo === 'nueva' ? 'Registrar devolución' : edicion.tipo === 'corregida' ? 'Registrar recepción corregida' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    );
  };

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Devoluciones de la cuenta de ${mes}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-rose-700">
          <Undo2 className="h-4 w-4" /> Devoluciones{devoluciones.length > 0 ? ` (${devoluciones.length})` : ''}
        </h5>
        {canEdit && !edicion && (
          <button type="button" disabled={Boolean(impedimento)} title={impedimento || undefined}
            onClick={() => { setError(''); setEdicion({ tipo: 'nueva', fecha: todayIso(), motivo: '' }); }} className={BOTON_PRIMARIO}>
            <Plus className="h-3.5 w-3.5" /> Nueva devolución
          </button>
        )}
      </div>
      {canEdit && !edicion && impedimento && <p className="mt-1 text-[11px] text-slate-500">{impedimento}</p>}

      {devoluciones.length === 0 && !edicion && <p className="mt-1.5 text-xs text-slate-500">Esta cuenta no ha sido devuelta.</p>}

      {devoluciones.length > 0 && (
        <ol className="mt-2 space-y-2" aria-label="Lista de devoluciones">
          {devoluciones.map((d) => {
            const esUltima = d.numero === ultima?.numero;
            const pendiente = !d.fechaRecepcionCorregida;
            return (
              <li key={d.numero} className={`rounded-md border px-3 py-2 text-xs ${pendiente ? 'border-amber-200 bg-amber-50/60' : 'border-slate-200 bg-slate-50'}`} aria-label={`Devolución No. ${d.numero}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-700">
                    <strong className="text-rose-700">No. {d.numero}</strong>
                    <span>Devuelta el {fmtDate(d.fechaDevolucion)}</span>
                    {pendiente
                      ? <span className="inline-flex items-center gap-1 font-semibold text-amber-700"><AlertTriangle className="h-3 w-3" /> Pendiente de corrección</span>
                      : <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><Check className="h-3 w-3" /> Recibida corregida el {fmtDate(d.fechaRecepcionCorregida)}</span>}
                  </div>
                  {esUltima && !edicion && (canEdit || canDelete) && (
                    <div className="flex items-center gap-2">
                      {canEdit && pendiente && (
                        <button type="button" onClick={() => { setError(''); setEdicion({ tipo: 'corregida', fecha: todayIso() }); }} className={BOTON}>
                          <CornerDownLeft className="h-3 w-3" /> Registrar recepción corregida
                        </button>
                      )}
                      {canEdit && (
                        <button type="button" aria-label={`Editar devolución No. ${d.numero}`} title="Editar" className="text-slate-400 hover:text-blue-600"
                          onClick={() => { setError(''); setEdicion({ tipo: 'editar', fecha: d.fechaDevolucion ?? '', motivo: d.motivo, corregida: d.fechaRecepcionCorregida ?? '' }); }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" onClick={() => eliminar(d)} aria-label={`Eliminar devolución No. ${d.numero}`} title="Eliminar" className="text-slate-400 hover:text-rose-600">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p className={`mt-1 whitespace-pre-wrap ${d.motivo ? 'text-slate-700' : 'font-semibold text-amber-700'}`}>{d.motivo ? <><span className="text-slate-500">Motivo:</span> {d.motivo}</> : 'Falta el motivo'}</p>
                {(d.registradaPor || d.registradaEn) && (
                  <p className="mt-0.5 text-[11px] text-slate-500">Registrada{d.registradaPor ? ` por ${d.registradaPor}` : ''}{d.registradaEn ? ` el ${fmtDate(d.registradaEn)}` : ''}</p>
                )}
                {formularioDe(d)}
              </li>
            );
          })}
        </ol>
      )}
      {formularioDe(null)}
      {error && <p className="mt-2 text-xs text-rose-700" role="alert">{error}</p>}
    </section>
  );
};
