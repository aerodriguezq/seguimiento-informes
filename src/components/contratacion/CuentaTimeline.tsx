import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, FolderOpen, Pencil, Trash2 } from 'lucide-react';
import {
  CampoCuenta, CAMPO_CUENTA_LABEL, Contratista, CuentaCobro, ESTADOS_CUENTA, ESTADOS_DE_DEVOLUCION, FechaCuenta,
  cambioDeEstado, camposFaltantes, camposRequeridos, fmtDate, fmtMoney, fmtPeriodo, fullName,
} from './contratacionShared';
import { ListaDesplegable, aOpciones } from '../common/ListaDesplegable';
import { DateInput, Field, INPUT } from './contratacionFields';
import { DocumentosCuenta, VinculoDrive } from './DocumentosCuenta';
import { BitacoraCuenta } from './BitacoraCuenta';
import { DevolucionesCuenta } from './DevolucionesCuenta';
import { ObservacionesCuenta } from './ObservacionesCuenta';
import { CertificadoAportes } from './CertificadoAportes';

export const EMPTY_CUENTA = {
  periodo: '', estado: 'Pendiente por radicar', fechaRecepcion: '', fechaDevolucion: '', motivoDevolucion: '',
  fechaRecepcionCorregida: '', fechaAprobacionEjecucion: '', fechaAprobacionJuridica: '', fechaEnvioPago: '', observaciones: '',
};
export type CuentaForm = typeof EMPTY_CUENTA;

interface Paso {
  estado: string; // estado de la cuenta al llegar a este paso
  titulo: string;
  fecha?: FechaCuenta;
  opcional?: boolean; // devolución y corrección: solo cuando aplican
}

const PASOS: Paso[] = [
  { estado: 'Recibida', titulo: 'Recepción de la cuenta', fecha: 'fechaRecepcion' },
  { estado: 'En revisión', titulo: 'En revisión' },
  { estado: 'Devuelta con observaciones', titulo: 'Devolución con observaciones', fecha: 'fechaDevolucion', opcional: true },
  { estado: 'Corregida / recibida de nuevo', titulo: 'Recepción de la cuenta corregida', fecha: 'fechaRecepcionCorregida', opcional: true },
  { estado: 'Aprobada', titulo: 'Aprobación área de ejecución', fecha: 'fechaAprobacionEjecucion' },
  { estado: 'Aprobada', titulo: 'Aprobación área jurídica', fecha: 'fechaAprobacionJuridica' },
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

type Datos = Pick<CuentaCobro, 'estado' | CampoCuenta> | CuentaForm;

const tuvoDevolucion = (c: Datos) => Boolean(c.fechaDevolucion || c.motivoDevolucion || c.fechaRecepcionCorregida)
  || c.estado === 'Devuelta con observaciones' || c.estado === 'Corregida / recibida de nuevo';

type Situacion = 'hecho' | 'actual' | 'falta' | 'pendiente';

// Ejecución y jurídica no son obligatorias para guardar "Aprobada" (cada una
// llega en su momento), pero mientras falte una, su paso se señala en ámbar
// -- aunque camposFaltantes ya no la traiga entre lo obligatorio.
const CAMPOS_APROBACION: FechaCuenta[] = ['fechaAprobacionEjecucion', 'fechaAprobacionJuridica'];

function situacionDe(paso: Paso, c: Datos, faltan: CampoCuenta[]): Situacion {
  const campos: CampoCuenta[] = paso.estado === 'Devuelta con observaciones' ? ['fechaDevolucion', 'motivoDevolucion'] : paso.fecha ? [paso.fecha] : [];
  const faltaAprobacion = paso.fecha && CAMPOS_APROBACION.includes(paso.fecha) && orden(c.estado) >= orden('Aprobada') && !c[paso.fecha];
  if (campos.some((campo) => faltan.includes(campo)) || faltaAprobacion) return 'falta';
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
      // Los pasos de devolución se registran en la sección Devoluciones.
      const accion = ESTADOS_DE_DEVOLUCION.includes(paso.estado) ? '' : avanza ? 'Registrar' : paso.fecha ? (fecha ? 'Editar' : 'Completar') : '';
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
        <li key={paso.fecha ?? paso.estado} data-paso={paso.estado} data-situacion={situacion} aria-current={situacion === 'actual' ? 'step' : undefined} className="relative min-w-24 flex-1">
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
      Identificación (No. de contrato): {contratista.numeroContrato || 'sin contrato'}, Fecha de recepción: {datos.fechaRecepcion ? fmtDate(datos.fechaRecepcion) : '—'}, C.C.: {contratista.cedula || '—'}, Nombre: <span className="uppercase">{fullName(contratista)}</span>, Estado: <span className="uppercase">{datos.estado}</span>
    </p>
  </div>
);

// Acceso directo a la carpeta de Drive vinculada a la cuenta, arriba en la
// tarjeta -- para ver de un vistazo cuál carpeta quedó vinculada (útil sobre
// todo cuando quedó vinculada sola, al detectar subcarpetas "Cuenta #N").
const AccesoDrive: React.FC<{ vinculo: VinculoDrive | null; mes: string }> = ({ vinculo, mes }) => {
  if (!vinculo) return null;
  return (
    <a href={vinculo.url} target="_blank" rel="noreferrer" title={`Abrir en Drive: ${vinculo.nombre || 'carpeta vinculada'}`}
      aria-label={`Abrir en Drive la carpeta de la cuenta de ${mes}`} className="text-slate-400 hover:text-blue-600">
      <FolderOpen className="h-4 w-4" />
    </a>
  );
};

const RECUADRO = 'border border-[#1e90ff] bg-white p-4';

interface CuentaTimelineProps {
  contratista: Contratista;
  cuenta: CuentaCobro;
  canEdit: boolean;
  canDelete: boolean;
  defaultOpen: boolean;
  onEdit: (form: Partial<CuentaForm>, foco: string) => void;
  onDelete: () => void;
  onChanged: () => Promise<void>;
}

// Lo que cambia al guardar la cuenta: recarga el historial.
const versionDe = (c: CuentaCobro) => [c.periodo, c.estado, c.fechaRecepcion, c.fechaDevolucion, c.motivoDevolucion, c.fechaRecepcionCorregida, c.fechaAprobacionEjecucion, c.fechaAprobacionJuridica, c.fechaEnvioPago, c.devoluciones.length].join('|');

// "2026-12" → { periodoMes: 12, periodoAnio: 2026 }, para la consulta del
// certificado -- nombres distintos de "mes" (la prop de la etiqueta en
// texto) para no chocar con ella al pasarlos juntos por spread.
const periodoDe = (periodo: string) => ({ periodoMes: Number(periodo.slice(5, 7)), periodoAnio: Number(periodo.slice(0, 4)) });

// Lectura: cada paso de la cuenta, qué fecha tiene y qué le falta.
export const CuentaTimeline: React.FC<CuentaTimelineProps> = ({ contratista, cuenta, canEdit, canDelete, defaultOpen, onEdit, onDelete, onChanged }) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [vinculoDrive, setVinculoDrive] = useState<VinculoDrive | null>(null);
  const faltan = camposFaltantes(cuenta);
  const pasos = numerarPasos(PASOS.filter((paso) => !paso.opcional || tuvoDevolucion(cuenta)), cuenta.devoluciones.length);
  const mes = fmtPeriodo(cuenta.periodo);

  const titulo = (
    <button type="button" onClick={() => setIsOpen((v) => !v)} aria-expanded={isOpen} className="inline-flex items-center gap-1.5">
      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />} Cuenta No. {cuenta.numero} · {mes}
    </button>
  );
  const acciones = (
    <>
      <AccesoDrive vinculo={vinculoDrive} mes={mes} />
      {canEdit && (
        <>
          <button type="button" onClick={() => onEdit({}, '')} aria-label={`Editar cuenta de ${mes}`} title="Editar" className="text-slate-400 hover:text-blue-600"><Pencil className="h-4 w-4" /></button>
          {canDelete && <button type="button" onClick={onDelete} aria-label={`Eliminar cuenta de ${mes}`} title="Eliminar" className="text-slate-400 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>}
        </>
      )}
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
          onPaso={canEdit ? (paso, avanza) => onEdit(avanza ? (cambioDeEstado(cuenta, paso.estado, paso.fecha) as Partial<CuentaForm>) : {}, paso.fecha ?? '') : undefined} />
      </div>
      <DevolucionesCuenta cuenta={cuenta} mes={mes} canEdit={canEdit} canDelete={canDelete && canEdit} onChanged={onChanged} />
      <DocumentosCuenta cuentaId={cuenta.id} mes={mes} canEdit={canEdit} onVinculoChange={setVinculoDrive} />
      <ObservacionesCuenta cuentaId={cuenta.id} mes={mes} version={versionDe(cuenta)} canEdit={canEdit} canDelete={canDelete && canEdit} onChanged={onChanged} />
      <CertificadoAportes contratistaId={contratista.id} cuentaId={cuenta.id} cedula={contratista.cedula} eps={contratista.eps} fechaExpedicionCedula={contratista.fechaExpedicionCedula} mes={mes} {...periodoDe(cuenta.periodo)} canUsar={canEdit} />
      <BitacoraCuenta cuentaId={cuenta.id} mes={mes} version={versionDe(cuenta)} />
    </article>
  );
};

interface CuentaEditorProps {
  contratista: Contratista;
  guardada?: CuentaCobro; // sin ella (cuenta nueva) no hay devoluciones, documentos ni historial
  canDelete?: boolean;
  onChanged?: () => Promise<void>;
  numero: number | null; // null = cuenta nueva
  initial: CuentaForm;
  foco: string; // campo del paso desde el que se entró
  isSaving: boolean;
  onTouched: () => void; // hay cambios sin guardar
  onCancel: () => void;
  onSave: (cuenta: CuentaForm) => void;
}

const CAMPOS_DEVOLUCION = ['fechaDevolucion', 'motivoDevolucion', 'fechaRecepcionCorregida'] as const;

// Edición: la misma línea con los datos de la cuenta. Las devoluciones no se
// editan aquí: van en su sección, debajo, una por una.
export const CuentaEditor: React.FC<CuentaEditorProps> = ({ contratista, guardada, canDelete = false, onChanged, numero, initial, foco, isSaving, onTouched, onCancel, onSave }) => {
  const [form, setForm] = useState<CuentaForm>(initial);
  const [vinculoDrive, setVinculoDrive] = useState<VinculoDrive | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const articuloRef = useRef<HTMLElement>(null);
  const set = (key: keyof CuentaForm) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  // Registrar o corregir una devolución cambia el estado y sus datos en el
  // servidor: el formulario los toma de ahí. Solo cuando cambian (no al abrir,
  // que puede traer un estado propuesto desde la línea de tiempo).
  const firmaGuardada = guardada ? [guardada.estado, guardada.fechaDevolucion, guardada.motivoDevolucion, guardada.fechaRecepcionCorregida, guardada.devoluciones.length].join('|') : '';
  const firmaPrevia = useRef(firmaGuardada);
  useEffect(() => {
    if (!guardada || firmaPrevia.current === firmaGuardada) return;
    firmaPrevia.current = firmaGuardada;
    setForm((prev) => ({
      ...prev,
      estado: guardada.estado,
      fechaDevolucion: guardada.fechaDevolucion ?? '',
      motivoDevolucion: guardada.motivoDevolucion,
      fechaRecepcionCorregida: guardada.fechaRecepcionCorregida ?? '',
    }));
  }, [firmaGuardada]);

  const requeridos = camposRequeridos(form);
  const faltan = camposFaltantes(form);
  const conDevolucion = tuvoDevolucion(form);
  const pasos = numerarPasos(PASOS.filter((paso) => !paso.opcional || conDevolucion), guardada?.devoluciones.length ?? 0);
  const req = (campo: CampoCuenta) => requeridos.includes(campo);
  const label = (campo: CampoCuenta) => `${CAMPO_CUENTA_LABEL[campo]}${req(campo) ? ' *' : ''}`;
  const mes = form.periodo ? fmtPeriodo(form.periodo) : numero === null ? 'la cuenta nueva' : `la cuenta No. ${numero}`;
  // "Devuelta" y "Corregida" los pone la sección Devoluciones; aquí solo se
  // muestran si la cuenta ya está en uno de ellos.
  const estados = ESTADOS_CUENTA.filter((estado) => !ESTADOS_DE_DEVOLUCION.includes(estado) || estado === guardada?.estado);

  // Tocar un paso pendiente lleva la cuenta hasta él; uno ya dado, a su fecha.
  const irAPaso = (paso: Paso, avanza: boolean) => {
    if (avanza) {
      onTouched();
      setForm((prev) => ({ ...prev, ...(cambioDeEstado(prev, paso.estado, paso.fecha) as Partial<CuentaForm>) }));
    }
    if (paso.fecha) articuloRef.current?.querySelector<HTMLInputElement>(`[name="${paso.fecha}"]`)?.focus();
  };

  // Los datos de devolución no viajan: el servidor conserva los guardados.
  const guardar = () => {
    const datos = { ...form } as Partial<CuentaForm>;
    for (const campo of CAMPOS_DEVOLUCION) delete datos[campo];
    onSave(datos as CuentaForm);
  };

  return (
    <article ref={articuloRef} className={`${RECUADRO} text-xs`} aria-label={`Cuenta de ${mes}`}>
      <DatosCuenta contratista={contratista} datos={form} titulo={numero === null ? 'Cuenta nueva' : `Cuenta No. ${numero}${form.periodo ? ` · ${fmtPeriodo(form.periodo)}` : ''}`}
        acciones={guardada && <AccesoDrive vinculo={vinculoDrive} mes={mes} />} />
      <div className="my-4">
        <LineaPasos datos={form} faltan={faltan} pasos={pasos} mes={mes} onPaso={isSaving ? undefined : irAPaso} />
      </div>
      {/* Cada sección guarda por su cuenta: van fuera del formulario. */}
      {guardada && <DevolucionesCuenta cuenta={guardada} mes={mes} canEdit={!isSaving} canDelete={canDelete && !isSaving} onChanged={onChanged ?? (async () => {})} />}
      <form ref={formRef} onChange={onTouched} onSubmit={(e) => { e.preventDefault(); guardar(); }} aria-label="Editar cuenta de cobro" className={guardada ? 'mt-4 border-t border-blue-100 pt-3' : ''}>
        {guardada && <h5 className="mb-3 text-[13px] font-semibold text-[#1a7fe0]">Datos de la cuenta</h5>}
        <fieldset disabled={isSaving} className={`space-y-4 ${guardada ? '' : 'border-t border-blue-100 pt-4'}`}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            <Field label="Mes de la cuenta *"><input type="month" required value={form.periodo} onChange={(e) => set('periodo')(e.target.value)} className={INPUT} /></Field>
            <Field label="Estado de la cuenta *">
              <ListaDesplegable label="Estado de la cuenta *" value={form.estado} opciones={aOpciones(estados)} className={INPUT}
                onChange={(estado) => { onTouched(); setForm((prev) => ({ ...prev, ...(cambioDeEstado(prev, estado) as Partial<CuentaForm>) })); }} />
            </Field>
            {pasos.map((paso) => paso.fecha && !(CAMPOS_DEVOLUCION as readonly string[]).includes(paso.fecha) && (
              <Field key={paso.fecha} label={label(paso.fecha)}>
                <DateInput name={paso.fecha} value={form[paso.fecha]} onChange={set(paso.fecha)} required={req(paso.fecha)} autoFocus={foco === paso.fecha} />
              </Field>
            ))}
          </div>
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
      {guardada && (
        <>
          <DocumentosCuenta cuentaId={guardada.id} mes={mes} canEdit={!isSaving} onVinculoChange={setVinculoDrive} />
          <ObservacionesCuenta cuentaId={guardada.id} mes={mes} version={versionDe(guardada)} canEdit={!isSaving} canDelete={canDelete && !isSaving} onChanged={onChanged ?? (async () => {})} />
          <CertificadoAportes contratistaId={contratista.id} cuentaId={guardada.id} cedula={contratista.cedula} eps={contratista.eps} fechaExpedicionCedula={contratista.fechaExpedicionCedula} mes={mes} {...periodoDe(guardada.periodo)} canUsar={!isSaving} />
          <BitacoraCuenta cuentaId={guardada.id} mes={mes} version={versionDe(guardada)} />
        </>
      )}
    </article>
  );
};
