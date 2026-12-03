import React, { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  CampoCuenta, CAMPO_CUENTA_LABEL, CuentaCobro, ESTADOS_CUENTA, ESTADO_STYLE,
  cambioDeEstado, camposFaltantes, camposRequeridos, fmtDate, fmtPeriodo,
} from './contratacionShared';
import { DateInput, Field, INPUT } from './contratacionFields';

export const EMPTY_CUENTA = {
  periodo: '', estado: 'Pendiente por radicar', fechaRecepcion: '', fechaDevolucion: '', motivoDevolucion: '',
  fechaRecepcionCorregida: '', fechaAprobacion: '', fechaEnvioPago: '', observaciones: '',
};
export type CuentaForm = typeof EMPTY_CUENTA;

interface Paso {
  estado: string; // estado de la cuenta al llegar a este paso
  titulo: string;
  fecha?: CampoCuenta;
  opcional?: boolean; // devolución y corrección: solo cuando aplican
}

const PASOS: Paso[] = [
  { estado: 'Recibida', titulo: 'Recepción de la cuenta', fecha: 'fechaRecepcion' },
  { estado: 'En revisión', titulo: 'En revisión' },
  { estado: 'Devuelta con observaciones', titulo: 'Devolución con observaciones', fecha: 'fechaDevolucion', opcional: true },
  { estado: 'Corregida / recibida de nuevo', titulo: 'Recepción de la cuenta corregida', fecha: 'fechaRecepcionCorregida', opcional: true },
  { estado: 'Aprobada', titulo: 'Aprobación', fecha: 'fechaAprobacion' },
  { estado: 'Enviada a pago', titulo: 'Envío a pago', fecha: 'fechaEnvioPago' },
  { estado: 'Pagada', titulo: 'Pagada' },
];

const orden = (estado: string) => (ESTADOS_CUENTA as readonly string[]).indexOf(estado);

type Datos = Pick<CuentaCobro, 'estado' | CampoCuenta> | CuentaForm;

const tuvoDevolucion = (c: Datos) => Boolean(c.fechaDevolucion || c.motivoDevolucion || c.fechaRecepcionCorregida)
  || c.estado === 'Devuelta con observaciones' || c.estado === 'Corregida / recibida de nuevo';

type Situacion = 'hecho' | 'actual' | 'falta' | 'pendiente';

function situacionDe(paso: Paso, c: Datos, faltan: CampoCuenta[]): Situacion {
  const campos: CampoCuenta[] = paso.estado === 'Devuelta con observaciones' ? ['fechaDevolucion', 'motivoDevolucion'] : paso.fecha ? [paso.fecha] : [];
  if (campos.some((campo) => faltan.includes(campo))) return 'falta';
  if (c.estado === paso.estado) return 'actual';
  if (paso.fecha && c[paso.fecha]) return 'hecho';
  return !paso.opcional && orden(c.estado) > orden(paso.estado) ? 'hecho' : 'pendiente';
}

const PUNTO: Record<Situacion, string> = {
  hecho: 'border-emerald-500 bg-emerald-500 text-white',
  actual: 'border-blue-600 bg-blue-600 text-white ring-4 ring-blue-100',
  falta: 'border-amber-500 bg-amber-50 text-amber-700',
  pendiente: 'border-slate-300 bg-white text-transparent',
};

const PasoLinea: React.FC<{ paso: Paso; situacion: Situacion; isLast: boolean; onClick?: () => void; children: React.ReactNode }> = ({ paso, situacion, isLast, onClick, children }) => (
  <li onClick={onClick} className={`relative flex gap-3 pb-4 last:pb-0 ${onClick ? 'cursor-pointer hover:bg-blue-50/60' : ''}`} data-paso={paso.estado} data-situacion={situacion}>
    {!isLast && <span aria-hidden="true" className={`absolute left-[9px] top-5 bottom-0 w-0.5 ${situacion === 'hecho' || situacion === 'actual' ? 'bg-emerald-300' : 'bg-slate-200'}`} />}
    <span aria-hidden="true" className={`relative z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${PUNTO[situacion]}`}>
      {situacion === 'falta' ? <AlertTriangle className="h-2.5 w-2.5" /> : <Check className="h-2.5 w-2.5" />}
    </span>
    <div className="min-w-0 flex-1">{children}</div>
  </li>
);

interface CuentaTimelineProps {
  cuenta: CuentaCobro;
  canEdit: boolean;
  canDelete: boolean;
  defaultOpen: boolean;
  onEdit: (form: Partial<CuentaForm>, foco: string) => void;
  onDelete: () => void;
}

// Lectura: cada paso de la cuenta, qué fecha tiene y qué le falta.
export const CuentaTimeline: React.FC<CuentaTimelineProps> = ({ cuenta, canEdit, canDelete, defaultOpen, onEdit, onDelete }) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const faltan = camposFaltantes(cuenta);
  const pasos = PASOS.filter((paso) => !paso.opcional || tuvoDevolucion(cuenta));
  const mes = fmtPeriodo(cuenta.periodo);

  return (
    <article className="rounded-xl border border-slate-200 text-xs" aria-label={`Cuenta de ${mes}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <button type="button" onClick={() => setIsOpen((v) => !v)} aria-expanded={isOpen} className="inline-flex items-center gap-1.5">
          {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" /> : <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}
          <span className="text-xs font-bold text-slate-900">No. {cuenta.numero} · {mes}</span>
        </button>
        <div className="flex items-center gap-2">
          {faltan.length > 0 && (
            <span title={faltan.map((campo) => CAMPO_CUENTA_LABEL[campo]).join(', ')} className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              <AlertTriangle className="h-3 w-3" /> {faltan.length === 1 ? 'Falta 1 dato' : `Faltan ${faltan.length} datos`}
            </span>
          )}
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ESTADO_STYLE[cuenta.estado]}`}>{cuenta.estado}</span>
          {canEdit && (
            <>
              <button type="button" onClick={() => onEdit({}, '')} aria-label={`Editar cuenta de ${mes}`} className="text-slate-400 hover:text-blue-600"><Pencil className="h-3.5 w-3.5" /></button>
              {canDelete && <button type="button" onClick={onDelete} aria-label={`Eliminar cuenta de ${mes}`} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>}
            </>
          )}
        </div>
      </div>

      {isOpen && (
        <div className="border-t border-slate-100 p-3">
          <ol>
            {pasos.map((paso, i) => {
              const situacion = situacionDe(paso, cuenta, faltan);
              const fecha = paso.fecha ? cuenta[paso.fecha] : null;
              const avanza = situacion === 'pendiente' && orden(paso.estado) > orden(cuenta.estado);
              const editar = () => onEdit(avanza ? (cambioDeEstado(cuenta, paso.estado) as Partial<CuentaForm>) : {}, paso.fecha ?? '');
              return (
                // El botón de texto sube el clic a la fila: un solo manejador.
                <PasoLinea key={paso.estado} paso={paso} situacion={situacion} isLast={i === pasos.length - 1} onClick={canEdit ? editar : undefined}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className={`font-semibold ${situacion === 'pendiente' ? 'text-slate-400' : 'text-slate-900'}`}>{paso.titulo}</p>
                    <div className="flex items-center gap-3">
                      {paso.fecha && <span className={fecha ? 'text-slate-700' : situacion === 'falta' ? 'font-semibold text-amber-700' : 'text-slate-400'}>{fecha ? fmtDate(fecha) : situacion === 'falta' ? 'Falta la fecha' : 'Pendiente'}</span>}
                      {canEdit && (paso.fecha || avanza) && (
                        <button
                          type="button"
                          aria-label={`${avanza ? 'Registrar' : fecha ? 'Editar' : 'Completar'} ${paso.titulo} de ${mes}`}
                          className="text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          <span className="text-[11px]">{avanza ? 'Registrar' : fecha ? 'Editar' : 'Completar'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {paso.estado === 'Devuelta con observaciones' && (
                    <p className={`mt-0.5 ${cuenta.motivoDevolucion ? 'text-rose-700' : 'font-semibold text-amber-700'}`}>
                      {cuenta.motivoDevolucion ? <><strong>Motivo de devolución:</strong> {cuenta.motivoDevolucion}</> : 'Falta el motivo'}
                    </p>
                  )}
                </PasoLinea>
              );
            })}
          </ol>
          {canEdit && !tuvoDevolucion(cuenta) && orden(cuenta.estado) >= orden('Recibida') && orden(cuenta.estado) < orden('Aprobada') && (
            <button type="button" onClick={() => onEdit(cambioDeEstado(cuenta, 'Devuelta con observaciones') as Partial<CuentaForm>, 'motivoDevolucion')} className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline">
              <Plus className="h-3 w-3" /> <span className="text-[11px]">Registrar devolución</span>
            </button>
          )}
          <p className="mt-3 border-t border-slate-100 pt-2 text-slate-600"><strong>Observaciones cuenta de cobro:</strong> {cuenta.observaciones || '—'}</p>
        </div>
      )}
    </article>
  );
};

interface CuentaEditorProps {
  initial: CuentaForm;
  foco: string; // campo del paso desde el que se entró
  isSaving: boolean;
  onTouched: () => void; // hay cambios sin guardar
  onCancel: () => void;
  onSave: (cuenta: CuentaForm) => void;
}

// Edición: la misma línea con todos sus campos. Lo obligatorio depende del
// estado elegido y se valida completo al guardar.
export const CuentaEditor: React.FC<CuentaEditorProps> = ({ initial, foco, isSaving, onTouched, onCancel, onSave }) => {
  const [form, setForm] = useState<CuentaForm>(initial);
  const [conDevolucion, setConDevolucion] = useState(tuvoDevolucion(initial));
  const set = (key: keyof CuentaForm) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const requeridos = camposRequeridos(form);
  const faltan = camposFaltantes(form);
  const muestraDevolucion = conDevolucion || tuvoDevolucion(form);
  const pasos = PASOS.filter((paso) => !paso.opcional || muestraDevolucion);
  const estadoDeDevolucion = form.estado === 'Devuelta con observaciones' || form.estado === 'Corregida / recibida de nuevo';
  const req = (campo: CampoCuenta) => requeridos.includes(campo);
  const label = (campo: CampoCuenta) => `${CAMPO_CUENTA_LABEL[campo]}${req(campo) ? ' *' : ''}`;

  const quitarDevolucion = () => {
    onTouched();
    setConDevolucion(false);
    setForm((prev) => ({ ...prev, fechaDevolucion: '', motivoDevolucion: '', fechaRecepcionCorregida: '' }));
  };

  return (
    <form onChange={onTouched} onSubmit={(e) => { e.preventDefault(); onSave(form); }} className="rounded-xl border border-blue-200 bg-blue-50/30 p-3 text-xs" aria-label="Editar cuenta de cobro">
      <fieldset disabled={isSaving} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Mes de la cuenta *"><input type="month" required value={form.periodo} onChange={(e) => set('periodo')(e.target.value)} className={INPUT} /></Field>
          <Field label="Estado de la cuenta *">
            <select value={form.estado} onChange={(e) => setForm((prev) => ({ ...prev, ...(cambioDeEstado(prev, e.target.value) as Partial<CuentaForm>) }))} className={INPUT}>
              {ESTADOS_CUENTA.map((o) => <option key={o}>{o}</option>)}
            </select>
          </Field>
        </div>

        <ol>
          {pasos.map((paso, i) => (
            <PasoLinea key={paso.estado} paso={paso} situacion={situacionDe(paso, form, faltan)} isLast={i === pasos.length - 1}>
              <p className="font-semibold text-slate-900">{paso.titulo}</p>
              {paso.fecha && (
                <div className="mt-1 max-w-56">
                  <Field label={label(paso.fecha)}><DateInput value={form[paso.fecha]} onChange={set(paso.fecha)} required={req(paso.fecha)} autoFocus={foco === paso.fecha} /></Field>
                </div>
              )}
              {paso.estado === 'Devuelta con observaciones' && (
                <div className="mt-2">
                  <Field label={label('motivoDevolucion')}>
                    <textarea rows={2} value={form.motivoDevolucion} required={req('motivoDevolucion')} autoFocus={foco === 'motivoDevolucion'} onChange={(e) => set('motivoDevolucion')(e.target.value)} className={INPUT} />
                  </Field>
                </div>
              )}
            </PasoLinea>
          ))}
        </ol>

        {muestraDevolucion ? (
          !estadoDeDevolucion && <button type="button" onClick={quitarDevolucion} className="text-[11px] font-semibold text-slate-500 hover:text-rose-700 hover:underline"><span className="text-[11px]">Quitar devolución y corrección</span></button>
        ) : (
          <button type="button" onClick={() => setConDevolucion(true)} className="inline-flex items-center gap-1 font-semibold text-rose-700 hover:underline"><Plus className="h-3 w-3" /> <span className="text-[11px]">Agregar devolución y corrección</span></button>
        )}

        <Field label="Observaciones cuenta de cobro">
          <textarea rows={2} value={form.observaciones} onChange={(e) => set('observaciones')(e.target.value)} className={INPUT} />
        </Field>
      </fieldset>
      {faltan.length > 0 && (
        <p className="mt-3 flex items-start gap-1.5 text-amber-800" role="status">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Para "{form.estado}" falta: {faltan.map((campo) => CAMPO_CUENTA_LABEL[campo]).join(', ')}.
        </p>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Cancelar</button>
        <button type="submit" disabled={isSaving} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">Guardar cuenta</button>
      </div>
    </form>
  );
};
