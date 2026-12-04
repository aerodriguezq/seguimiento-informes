import React, { useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  CampoCuenta, CAMPO_CUENTA_LABEL, Contratista, CuentaCobro, Devolucion, ESTADOS_CUENTA,
  borradorNuevaDevolucion, cambioDeEstado, camposFaltantes, camposRequeridos, devolucionCerrada, fmtDate, fmtMoney, fmtPeriodo, fullName,
} from './contratacionShared';
import { ListaDesplegable, aOpciones } from '../common/ListaDesplegable';
import { DateInput, Field, INPUT } from './contratacionFields';
import { DocumentosCuenta } from './DocumentosCuenta';
import { BitacoraCuenta } from './BitacoraCuenta';

export const EMPTY_CUENTA = {
  periodo: '', estado: 'Pendiente por radicar', fechaRecepcion: '', fechaDevolucion: '', motivoDevolucion: '',
  fechaRecepcionCorregida: '', fechaAprobacion: '', fechaEnvioPago: '', observaciones: '',
  nuevaDevolucion: '', // '1' = los campos de devolución abren una devolución nueva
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

// Con varias devoluciones, los pasos de devolución llevan el número de la que
// está en curso.
const numerarPasos = (pasos: Paso[], numero: number) => (numero <= 1 ? pasos : pasos.map((paso) => (
  paso.estado === 'Devuelta con observaciones' ? { ...paso, titulo: `Devolución No. ${numero}` }
    : paso.estado === 'Corregida / recibida de nuevo' ? { ...paso, titulo: `Recepción corregida No. ${numero}` } : paso
)));

// Todas las devoluciones de la cuenta, en orden: cada una con su motivo y si
// ya volvió corregida.
const ListaDevoluciones: React.FC<{ devoluciones: Devolucion[]; titulo: string }> = ({ devoluciones, titulo }) => (
  <section className="mt-3" aria-label={titulo}>
    <h6 className="text-xs font-semibold text-rose-700">{titulo}</h6>
    <ol className="mt-1.5 space-y-1.5">
      {devoluciones.map((d) => (
        <li key={d.numero} className="rounded-md border border-rose-100 bg-rose-50/60 px-3 py-1.5 text-xs">
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-slate-700">
            <strong className="text-rose-700">No. {d.numero}</strong>
            <span>Devuelta: {fmtDate(d.fechaDevolucion)}</span>
            {d.fechaRecepcionCorregida
              ? <span>Recibida corregida: {fmtDate(d.fechaRecepcionCorregida)}</span>
              : <span className="font-semibold text-amber-700">Pendiente de corrección</span>}
          </div>
          <p className={`whitespace-pre-wrap ${d.motivo ? 'text-slate-600' : 'font-semibold text-amber-700'}`}>{d.motivo ? `Motivo: ${d.motivo}` : 'Falta el motivo'}</p>
        </li>
      ))}
    </ol>
  </section>
);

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
  hecho: 'bg-[#1e90ff] text-white',
  actual: 'bg-[#1e90ff] text-white ring-4 ring-[#1e90ff]/20',
  falta: 'bg-amber-500 text-white',
  pendiente: 'bg-[#808080] text-transparent',
};

const TEXTO: Record<Situacion, string> = { hecho: 'text-[#1a7fe0]', actual: 'text-[#1a7fe0]', falta: 'text-amber-700', pendiente: 'text-[#6b6b6b]' };

interface LineaPasosProps {
  datos: Datos;
  faltan: CampoCuenta[];
  pasos: Paso[];
  mes: string;
  onPaso?: (paso: Paso, avanza: boolean) => void; // sin él, es solo lectura
}

// Línea horizontal: un círculo por paso, unidos hasta donde va la cuenta.
const LineaPasos: React.FC<LineaPasosProps> = ({ datos, faltan, pasos, mes, onPaso }) => (
  <ol className="flex overflow-x-auto px-1 pb-1 pt-2" aria-label="Línea de tiempo">
    {pasos.map((paso, i) => {
      const situacion = situacionDe(paso, datos, faltan);
      const fecha = paso.fecha ? datos[paso.fecha] : null;
      const avanza = situacion === 'pendiente' && orden(paso.estado) > orden(datos.estado);
      const devuelta = paso.estado === 'Devuelta con observaciones' && situacion !== 'pendiente';
      const accion = avanza ? 'Registrar' : paso.fecha ? (fecha ? 'Editar' : 'Completar') : '';
      const contenido = (
        <>
          <span aria-hidden="true" className={`relative z-10 flex h-11 w-11 items-center justify-center rounded-full ${devuelta && situacion !== 'falta' ? 'bg-rose-500 text-white' : PUNTO[situacion]}`}>
            {situacion === 'falta' || devuelta ? <AlertTriangle className="h-5 w-5" /> : <Check className="h-5 w-5" strokeWidth={4} />}
          </span>
          <span className={`mt-3 text-[13px] font-medium leading-snug ${devuelta && situacion !== 'falta' ? 'text-rose-600' : TEXTO[situacion]}`}>{paso.titulo}</span>
          {paso.fecha && situacion !== 'pendiente' && (
            <span className={`mt-1 text-[11px] ${fecha ? 'text-slate-600' : 'font-semibold text-amber-700'}`}>{fecha ? fmtDate(fecha) : 'Falta la fecha'}</span>
          )}
          {onPaso && accion && <span className="mt-1 text-[11px] text-slate-500 underline-offset-2 group-hover:underline">{accion}</span>}
        </>
      );
      return (
        <li key={paso.estado} data-paso={paso.estado} data-situacion={situacion} aria-current={situacion === 'actual' ? 'step' : undefined} className="relative min-w-24 flex-1">
          {i > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-[19px] h-1.5 w-full ${situacion === 'pendiente' ? 'bg-[#808080]' : 'bg-[#1e90ff]'}`} />}
          {onPaso && accion ? (
            <button type="button" onClick={() => onPaso(paso, avanza)} aria-label={`${accion} ${paso.titulo} de ${mes}`} className="group relative flex w-full cursor-pointer flex-col items-center px-1.5 text-center">{contenido}</button>
          ) : (
            <div className="relative flex flex-col items-center px-1.5 text-center">{contenido}</div>
          )}
        </li>
      );
    })}
  </ol>
);

// Encabezado del recuadro: los datos de la cuenta y de quien la cobra. El
// monto son los honorarios mensuales de la persona.
const DatosCuenta: React.FC<{ contratista: Contratista; titulo: React.ReactNode; datos: Datos; acciones?: React.ReactNode }> = ({ contratista, titulo, datos, acciones }) => (
  <div className="text-[14px] leading-relaxed text-[#1a7fe0]">
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
      <div>{titulo}</div>
      <div className="flex items-center gap-3"><span>Monto: {contratista.honorarios === null ? '—' : `COP ${fmtMoney(contratista.honorarios).replace('$ ', '')}`}</span>{acciones}</div>
    </div>
    <p>
      {contratista.numeroContrato && <>Contrato: {contratista.numeroContrato}, </>}
      Fecha de recepción: {datos.fechaRecepcion ? fmtDate(datos.fechaRecepcion) : '—'}, Identificación: {contratista.cedula || '—'}, Nombre: <span className="uppercase">{fullName(contratista)}</span>, Estado: <span className="uppercase">{datos.estado}</span>
    </p>
  </div>
);

const RECUADRO = 'border border-[#1e90ff] bg-white p-4';

interface CuentaTimelineProps {
  contratista: Contratista;
  cuenta: CuentaCobro;
  canEdit: boolean;
  canDelete: boolean;
  defaultOpen: boolean;
  onEdit: (form: Partial<CuentaForm>, foco: string) => void;
  onDelete: () => void;
  onObservacion: () => void;
}

// Lo que cambia al guardar la cuenta (sin las observaciones, que van aparte).
const versionDe = (c: CuentaCobro) => [c.periodo, c.estado, c.fechaRecepcion, c.fechaDevolucion, c.motivoDevolucion, c.fechaRecepcionCorregida, c.fechaAprobacion, c.fechaEnvioPago, c.devoluciones.length].join('|');

// Lectura: cada paso de la cuenta, qué fecha tiene y qué le falta.
export const CuentaTimeline: React.FC<CuentaTimelineProps> = ({ contratista, cuenta, canEdit, canDelete, defaultOpen, onEdit, onDelete, onObservacion }) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const faltan = camposFaltantes(cuenta);
  const pasos = numerarPasos(PASOS.filter((paso) => !paso.opcional || tuvoDevolucion(cuenta)), cuenta.devoluciones.length);
  const mes = fmtPeriodo(cuenta.periodo);

  const titulo = (
    <button type="button" onClick={() => setIsOpen((v) => !v)} aria-expanded={isOpen} className="inline-flex items-center gap-1.5">
      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />} Cuenta No. {cuenta.numero} · {mes}
    </button>
  );
  const acciones = canEdit && (
    <>
      <button type="button" onClick={() => onEdit({}, '')} aria-label={`Editar cuenta de ${mes}`} title="Editar" className="text-slate-400 hover:text-blue-600"><Pencil className="h-4 w-4" /></button>
      {canDelete && <button type="button" onClick={onDelete} aria-label={`Eliminar cuenta de ${mes}`} title="Eliminar" className="text-slate-400 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>}
    </>
  );

  if (!isOpen) {
    return (
      <article className={`${RECUADRO} py-2.5!`} aria-label={`Cuenta de ${mes}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[14px] text-[#1a7fe0]">{titulo}<div className="flex items-center gap-3"><span className="uppercase">{cuenta.estado}</span>{acciones}</div></div>
      </article>
    );
  }

  return (
    <article className={RECUADRO} aria-label={`Cuenta de ${mes}`}>
      <DatosCuenta contratista={contratista} titulo={titulo} datos={cuenta} acciones={acciones} />
      {faltan.length > 0 && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-amber-700" title={faltan.map((campo) => CAMPO_CUENTA_LABEL[campo]).join(', ')}>
          <AlertTriangle className="h-3.5 w-3.5" /> {faltan.length === 1 ? 'Falta 1 dato' : `Faltan ${faltan.length} datos`}
        </p>
      )}
      <div className="mt-4">
        <LineaPasos datos={cuenta} faltan={faltan} pasos={pasos} mes={mes}
          onPaso={canEdit ? (paso, avanza) => onEdit(avanza ? (cambioDeEstado(cuenta, paso.estado) as Partial<CuentaForm>) : {}, paso.fecha ?? '') : undefined} />
      </div>
      {cuenta.devoluciones.length > 0 && <ListaDevoluciones devoluciones={cuenta.devoluciones} titulo={`Devoluciones (${cuenta.devoluciones.length})`} />}
      {cuenta.devoluciones.length === 0 && tuvoDevolucion(cuenta) && (
        <p className={`mt-3 text-xs ${cuenta.motivoDevolucion ? 'text-rose-700' : 'font-semibold text-amber-700'}`}>
          {cuenta.motivoDevolucion ? <><strong>Motivo de devolución:</strong> {cuenta.motivoDevolucion}</> : 'Falta el motivo de devolución'}
        </p>
      )}
      {canEdit && !tuvoDevolucion(cuenta) && orden(cuenta.estado) >= orden('Recibida') && orden(cuenta.estado) < orden('Aprobada') && (
        <button type="button" onClick={() => onEdit(cambioDeEstado(cuenta, 'Devuelta con observaciones') as Partial<CuentaForm>, 'motivoDevolucion')} className="mt-3 inline-flex items-center gap-1 text-xs! font-semibold! text-rose-700 hover:underline">
          <Plus className="h-3 w-3" /> Registrar devolución
        </button>
      )}
      {canEdit && tuvoDevolucion(cuenta) && devolucionCerrada(cuenta) && orden(cuenta.estado) < orden('Aprobada') && (
        <button type="button" onClick={() => onEdit(borradorNuevaDevolucion() as Partial<CuentaForm>, 'motivoDevolucion')} className="mt-3 inline-flex items-center gap-1 text-xs! font-semibold! text-rose-700 hover:underline">
          <Plus className="h-3 w-3" /> Registrar otra devolución
        </button>
      )}
      <DocumentosCuenta cuentaId={cuenta.id} mes={mes} canEdit={canEdit} />
      <BitacoraCuenta cuentaId={cuenta.id} mes={mes} canEdit={canEdit} canDelete={canDelete && canEdit} version={versionDe(cuenta)} onObservacion={onObservacion} />
    </article>
  );
};

interface CuentaEditorProps {
  contratista: Contratista;
  cuentaId?: string; // sin él (cuenta nueva) no hay documentos ni historial
  devoluciones?: Devolucion[]; // las guardadas
  canDelete?: boolean;
  onObservacion?: () => void;
  numero: number | null; // null = cuenta nueva
  initial: CuentaForm;
  foco: string; // campo del paso desde el que se entró
  isSaving: boolean;
  onTouched: () => void; // hay cambios sin guardar
  onCancel: () => void;
  onSave: (cuenta: CuentaForm) => void;
}

// Edición: la misma línea con todos sus campos. Lo obligatorio depende del
// estado elegido y se valida completo al guardar.
export const CuentaEditor: React.FC<CuentaEditorProps> = ({ contratista, cuentaId, devoluciones = [], canDelete = false, onObservacion, numero, initial, foco, isSaving, onTouched, onCancel, onSave }) => {
  const [form, setForm] = useState<CuentaForm>(initial);
  const formRef = useRef<HTMLFormElement>(null);
  const [conDevolucion, setConDevolucion] = useState(tuvoDevolucion(initial));
  const set = (key: keyof CuentaForm) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const requeridos = camposRequeridos(form);
  const faltan = camposFaltantes(form);
  const muestraDevolucion = conDevolucion || tuvoDevolucion(form);
  // Los campos de devolución son los de la última guardada o, si se está
  // registrando otra, los de la nueva. Las anteriores no se tocan.
  const esNueva = form.nuevaDevolucion === '1';
  const anteriores = esNueva ? devoluciones : devoluciones.slice(0, -1);
  const numeroDevolucion = esNueva ? devoluciones.length + 1 : Math.max(devoluciones.length, 1);
  const pasos = numerarPasos(PASOS.filter((paso) => !paso.opcional || muestraDevolucion), numeroDevolucion);
  const estadoDeDevolucion = form.estado === 'Devuelta con observaciones' || form.estado === 'Corregida / recibida de nuevo';
  const req = (campo: CampoCuenta) => requeridos.includes(campo);
  const label = (campo: CampoCuenta) => `${CAMPO_CUENTA_LABEL[campo]}${req(campo) ? ' *' : ''}`;

  const quitarDevolucion = () => {
    onTouched();
    setConDevolucion(false);
    setForm((prev) => ({ ...prev, fechaDevolucion: '', motivoDevolucion: '', fechaRecepcionCorregida: '' }));
  };

  // Tocar un paso pendiente lleva la cuenta hasta él; uno ya dado, a su fecha.
  const irAPaso = (paso: Paso, avanza: boolean) => {
    if (avanza) {
      onTouched();
      setForm((prev) => ({ ...prev, ...(cambioDeEstado(prev, paso.estado) as Partial<CuentaForm>) }));
    }
    if (paso.fecha) formRef.current?.querySelector<HTMLInputElement>(`[name="${paso.fecha}"]`)?.focus();
  };

  return (
    <article className={`${RECUADRO} text-xs`}>
      <form ref={formRef} onChange={onTouched} onSubmit={(e) => { e.preventDefault(); onSave(form); }} aria-label="Editar cuenta de cobro">
        <DatosCuenta contratista={contratista} datos={form} titulo={numero === null ? 'Cuenta nueva' : `Cuenta No. ${numero}${form.periodo ? ` · ${fmtPeriodo(form.periodo)}` : ''}${esNueva ? ` · nueva devolución No. ${numeroDevolucion}` : ''}`} />
        <div className="my-4">
          <LineaPasos datos={form} faltan={faltan} pasos={pasos} mes={form.periodo ? fmtPeriodo(form.periodo) : 'la cuenta nueva'} onPaso={isSaving ? undefined : irAPaso} />
        </div>
        <fieldset disabled={isSaving} className="space-y-4 border-t border-blue-100 pt-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            <Field label="Mes de la cuenta *"><input type="month" required value={form.periodo} onChange={(e) => set('periodo')(e.target.value)} className={INPUT} /></Field>
            <Field label="Estado de la cuenta *">
              <ListaDesplegable label="Estado de la cuenta *" value={form.estado} opciones={aOpciones(ESTADOS_CUENTA)} className={INPUT}
                onChange={(estado) => {
                  onTouched();
                  setForm((prev) => (
                    // Devolver de nuevo una cuenta que ya volvió corregida abre otra devolución.
                    estado === 'Devuelta con observaciones' && prev.estado !== estado && prev.nuevaDevolucion !== '1' && devolucionCerrada({ devoluciones }) && tuvoDevolucion(prev)
                      ? { ...prev, ...(borradorNuevaDevolucion() as Partial<CuentaForm>) }
                      : { ...prev, ...(cambioDeEstado(prev, estado) as Partial<CuentaForm>) }
                  ));
                }} />
            </Field>
            {pasos.map((paso) => paso.fecha && (
              <Field key={paso.fecha} label={label(paso.fecha)}>
                <DateInput name={paso.fecha} value={form[paso.fecha]} onChange={set(paso.fecha)} required={req(paso.fecha)} autoFocus={foco === paso.fecha} />
              </Field>
            ))}
          </div>
          {muestraDevolucion && (anteriores.length > 0 || esNueva) && (
            <p className="rounded-md bg-rose-50 px-3 py-1.5 font-semibold text-rose-700" role="note">
              {esNueva ? `Nueva devolución No. ${numeroDevolucion}.` : `Las fechas y el motivo de devolución son los de la devolución No. ${numeroDevolucion}.`}{anteriores.length > 0 ? ' Las anteriores quedan guardadas abajo.' : ''}
            </p>
          )}
          {muestraDevolucion && (
            <Field label={label('motivoDevolucion')}>
              <textarea rows={2} value={form.motivoDevolucion} required={req('motivoDevolucion')} autoFocus={foco === 'motivoDevolucion'} onChange={(e) => set('motivoDevolucion')(e.target.value)} className={INPUT} />
            </Field>
          )}

          {muestraDevolucion ? (
            !estadoDeDevolucion && <button type="button" onClick={quitarDevolucion} className="text-[11px] font-semibold text-slate-500 hover:text-rose-700 hover:underline"><span className="text-[11px]">{devoluciones.length > 1 ? `Quitar la devolución No. ${numeroDevolucion}` : 'Quitar devolución y corrección'}</span></button>
          ) : (
            <button type="button" onClick={() => setConDevolucion(true)} className="inline-flex items-center gap-1 font-semibold text-rose-700 hover:underline"><Plus className="h-3 w-3" /> <span className="text-[11px]">Agregar devolución y corrección</span></button>
          )}

          {anteriores.length > 0 && <ListaDevoluciones devoluciones={anteriores} titulo={`Devoluciones anteriores (${anteriores.length})`} />}
          {/* En una cuenta ya creada las observaciones se agregan una a una (abajo). */}
          {!cuentaId && (
            <Field label="Observación">
              <textarea rows={2} value={form.observaciones} onChange={(e) => set('observaciones')(e.target.value)} className={INPUT} />
            </Field>
          )}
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
      {/* Fuera del formulario: tiene el suyo y no cuenta como cambio sin guardar. */}
      {cuentaId && <DocumentosCuenta cuentaId={cuentaId} mes={form.periodo ? fmtPeriodo(form.periodo) : `la cuenta No. ${numero}`} canEdit={!isSaving} />}
      {cuentaId && (
        <BitacoraCuenta cuentaId={cuentaId} mes={form.periodo ? fmtPeriodo(form.periodo) : `la cuenta No. ${numero}`} canEdit={!isSaving} canDelete={canDelete && !isSaving}
          version={`${numero}`} onObservacion={() => onObservacion?.()} />
      )}
    </article>
  );
};
