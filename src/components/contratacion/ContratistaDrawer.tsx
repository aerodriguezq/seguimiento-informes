import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plus, Reply, Trash2, X } from 'lucide-react';
import { CampoConSugerencias, ListaDesplegable, aOpciones } from '../common/ListaDesplegable';
import { CurrencyInput } from '../common/CurrencyInput';
import { ChecklistContratista, avanceChecklist } from './ChecklistContratista';
import { HistorialContrato } from './HistorialContrato';
import { ObservacionesContratista } from './ObservacionesContratista';
import { PrevisionCuentas } from './PrevisionCuentas';
import { CuentaEditor, CuentaForm, CuentaTimeline, EMPTY_CUENTA } from './CuentaTimeline';
import { DateInput, Field, INPUT } from './contratacionFields';
import { Seccion } from './ContratacionShell';
import { CHECKLIST_CONTRATISTA, Contratista, CuentaCobro, DOCUMENTOS_OPCIONES, contratacionRequest, fmtPeriodo, fullName, todayIso } from './contratacionShared';
import { AFPS_ARL, SEXOS_ARL, TIPOS_DOCUMENTO_ARL } from '../../../server/contratacion-arl';
import { MunicipioSelect } from './ArlPanel';
import { CatalogosArl, cargarPlantilla } from './plantillaArl';

const EMPTY_PERSONA = {
  nombres: '', apellidos: '', cedula: '', tipoDocumento: '', celular: '', celular2: '', cargo: '', municipio: '', eps: '', fechaExpedicionCedula: '', honorarios: '',
  fechaNacimiento: '', sexo: '', correo: '', direccion: '', municipioResidencia: '', afp: '', actividadEconomica: '',
  fechaSolicitudDocumentos: '', documentosCompletos: 'Pendiente', fechaSolicitudJuridica: '', fechaRecepcionContrato: '',
  numeroContrato: '', fechaInicio: '', fechaFin: '', fechaLiquidacion: '', motivoLiquidacion: '',
};
type PersonaForm = typeof EMPTY_PERSONA;

// Para la descarga automática del certificado de aportes (ver
// CertificadoAportes), el servidor busca la que más se parezca entre las que
// tiene el portal -- no hace falta que el nombre quede exacto.
const EPS_SUGERIDAS = [
  'Nueva EPS', 'Sanitas', 'Salud Total', 'Compensar', 'Sura', 'Famisanar', 'Coosalud', 'Salud Mía', 'S.O.S.', 'Aliansalud', 'Mutual Ser', 'Comfenalco Valle',
];

function pickForm<T extends Record<string, string>>(empty: T, source: object): T {
  return Object.fromEntries(Object.keys(empty).map((key) => [key, String((source as any)[key] ?? '')])) as T;
}

export type FichaTab = 'datos' | 'contratacion' | 'checklist';

export interface CuentaDraft { id: string | null; form: Partial<CuentaForm>; foco?: string }

interface ContratistaDrawerProps {
  contratista: Contratista | null; // null = persona nueva
  projectId: string;
  seccion: Seccion; // la ficha muestra la persona o sus cuentas, nunca ambas
  canEdit: boolean;
  canDelete: boolean; // solo administradores
  cargos: string[];
  municipios: string[];
  initialCuenta?: CuentaDraft; // abre directo una cuenta en edición
  initialTab?: FichaTab;
  initialNotice?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
  onDelete: (contratista: Contratista) => Promise<boolean>;
  onChanged: () => Promise<void>;
}

export const ContratistaDrawer: React.FC<ContratistaDrawerProps> = ({
  contratista, projectId, seccion, canEdit, canDelete, cargos, municipios, initialCuenta, initialTab, initialNotice, onClose, onCreated, onDelete, onChanged,
}) => {
  const [form, setForm] = useState<PersonaForm>(contratista ? pickForm(EMPTY_PERSONA, contratista) : EMPTY_PERSONA);
  // Municipio de residencia necesita la lista de municipios de la plantilla
  // de la ARL (departamento + municipio exactos), igual que en esa sección.
  const [catalogos, setCatalogos] = useState<CatalogosArl | null>(null);
  useEffect(() => { cargarPlantilla().then((p) => setCatalogos(p.catalogos)).catch(() => {}); }, []);
  const [motivoCambioFechas, setMotivoCambioFechas] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(initialNotice ?? '');
  const [tab, setTab] = useState<FichaTab>(initialTab ?? 'datos');
  const [editing, setEditingRaw] = useState<CuentaDraft | null>(initialCuenta ?? null);
  // Abrir una cuenta para editarla no es un cambio; proponer un estado sí.
  const [cuentaTouched, setCuentaTouched] = useState(Boolean(initialCuenta?.id && Object.keys(initialCuenta.form).length));
  const setEditing = (draft: CuentaDraft | null) => {
    setEditingRaw(draft);
    setCuentaTouched(Boolean(draft?.id && Object.keys(draft.form).length));
  };
  const verCuentas = seccion === 'cuentas' && contratista !== null;

  const set = (key: keyof PersonaForm) => (value: string) => {
    setIsDirty(true);
    setNotice('');
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleClose = () => {
    if ((isDirty || (editing && cuentaTouched)) && !window.confirm('Hay cambios sin guardar. ¿Cerrar de todas formas?')) return;
    onClose();
  };

  const run = async (action: () => Promise<unknown>) => {
    setIsSaving(true);
    setError('');
    setNotice('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible guardar.');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.nombres.trim()) {
      setTab('datos');
      setError('Los nombres son obligatorios.');
      return;
    }
    const fechas = form.fechaFin && form.fechaInicio && form.fechaFin < form.fechaInicio ? 'La fecha de fin no puede ser anterior a la de inicio.'
      : form.fechaLiquidacion && form.fechaInicio && form.fechaLiquidacion < form.fechaInicio ? 'La liquidación anticipada no puede ser anterior a la fecha de inicio.'
      : form.fechaLiquidacion && form.fechaFin && form.fechaLiquidacion >= form.fechaFin ? 'La liquidación anticipada debe ser antes de la fecha de fin del contrato.' : '';
    if (fechas) {
      setTab('contratacion');
      setError(fechas);
      return;
    }
    const data = { ...form, honorarios: form.honorarios === '' ? null : Number(form.honorarios) };
    let createdId = '';
    const saved = await run(async () => {
      if (contratista) {
        await contratacionRequest('PATCH', {}, { kind: 'contratista', id: Number(contratista.id), data, motivoCambioFechas });
      } else {
        const created = await contratacionRequest<{ id: string }>('POST', {}, { kind: 'contratista', data: { ...data, projectId: Number(projectId) } });
        createdId = created.id;
      }
      await onChanged();
    });
    if (!saved) return;
    setIsDirty(false);
    setMotivoCambioFechas('');
    setNotice('Datos guardados.');
    if (createdId) onCreated(createdId);
  };

  const handleDelete = async () => {
    if (!contratista) return;
    setIsSaving(true);
    if (!(await onDelete(contratista))) setIsSaving(false);
  };

  const handleSaveCuenta = async (id: string | null, cuenta: CuentaForm) => {
    if (!contratista) return;
    const saved = await run(async () => {
      await (id
        ? contratacionRequest('PATCH', {}, { kind: 'contratacionCuenta', id: Number(id), data: cuenta })
        : contratacionRequest('POST', {}, { kind: 'contratacionCuenta', data: { ...cuenta, contratistaId: Number(contratista.id) } }));
      await onChanged();
    });
    if (!saved) return;
    setEditing(null);
    setNotice('Cuenta de cobro guardada.');
  };

  const handleDeleteCuenta = async (cuenta: CuentaCobro) => {
    if (!window.confirm(`¿Eliminar la cuenta de ${fmtPeriodo(cuenta.periodo)}? Esta acción no se puede deshacer.`)) return;
    const deleted = await run(async () => {
      await contratacionRequest('DELETE', { kind: 'contratacionCuenta', id: cuenta.id });
      await onChanged();
    });
    if (deleted) setNotice('Cuenta de cobro eliminada.');
  };

  return (
    <div className={`fixed inset-0 z-50 flex bg-slate-900/50 ${verCuentas ? 'items-center justify-center p-2 sm:p-6' : 'justify-end'}`} role="dialog" aria-modal="true" aria-label={contratista ? fullName(contratista) : 'Nuevo contratista'}>
      <button type="button" className={verCuentas ? 'absolute inset-0 cursor-default' : 'flex-1 cursor-default'} onClick={handleClose} aria-label="Cerrar ficha" tabIndex={-1} />
      <div className={`relative flex w-full flex-col bg-white shadow-2xl ${verCuentas ? 'max-h-full max-w-5xl rounded-lg' : 'h-full max-w-2xl'}`}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900">{contratista ? fullName(contratista) : 'Nuevo contratista'}</h3>
            <p className="truncate text-[11px] text-slate-500">
              {contratista ? `${contratista.numeroContrato ? `Contrato ${contratista.numeroContrato}` : 'Sin No. de contrato'} · ${contratista.cargo || 'Sin cargo'} · ${contratista.municipio || 'Sin municipio'}` : 'Sus cuentas de cobro se llevan aparte, en Cuentas de cobro.'}
            </p>
          </div>
          <button type="button" onClick={handleClose} aria-label="Cerrar" className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>

        {!verCuentas && <div className="flex gap-1 overflow-x-auto border-b border-slate-100 px-4 pt-2" role="tablist" aria-label="Información de la persona">
          {([
            ['datos', 'Datos personales'],
            ['contratacion', 'Proceso de contratación'],
            ...(contratista ? [['checklist', `Checklist (${avanceChecklist(contratista)}/${CHECKLIST_CONTRATISTA.length})`]] : []),
          ] as [FichaTab, string][]).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`whitespace-nowrap border-b-2 px-3 py-2 text-xs font-semibold ${tab === key ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>{label}</button>
          ))}
        </div>}

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {notice && <p className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800" role="status"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {notice}</p>}
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700" role="alert">{error}</p>}

          {/* Las pestañas se ocultan, no se desmontan: cambiar de pestaña no pierde lo escrito. */}
          {!verCuentas && <form id="contratista-form" onSubmit={handleSave} noValidate>
            <fieldset disabled={!canEdit || isSaving}>
              <Section title="Datos del contratista" hidden={tab !== 'datos'}>
                <Field label="No. de contrato (identificación)" wide><input value={form.numeroContrato} onChange={(e) => set('numeroContrato')(e.target.value)} placeholder="No se repite en el proyecto" className={INPUT} /></Field>
                <Field label="Nombres *"><input required value={form.nombres} onChange={(e) => set('nombres')(e.target.value)} className={INPUT} /></Field>
                <Field label="Apellidos"><input value={form.apellidos} onChange={(e) => set('apellidos')(e.target.value)} className={INPUT} /></Field>
                <Field label="Tipo de documento">
                  <select value={form.tipoDocumento || 'CC'} onChange={(e) => set('tipoDocumento')(e.target.value === 'CC' ? '' : e.target.value)} className={INPUT} aria-label="Tipo de documento">
                    {TIPOS_DOCUMENTO_ARL.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </Field>
                <Field label="No. de cédula"><input inputMode="numeric" value={form.cedula} onChange={(e) => set('cedula')(e.target.value)} className={INPUT} /></Field>
                <Field label="Fecha de expedición de la cédula"><DateInput value={form.fechaExpedicionCedula} onChange={set('fechaExpedicionCedula')} /></Field>
                <Field label="Fecha de nacimiento">
                  <input type="date" min="1940-01-01" max="2100-12-31" value={form.fechaNacimiento} onChange={(e) => set('fechaNacimiento')(e.target.value)} className={INPUT} />
                </Field>
                <Field label="Sexo">
                  <select value={form.sexo} onChange={(e) => set('sexo')(e.target.value)} className={INPUT} aria-label="Sexo">
                    <option value="">Elegir…</option>
                    {SEXOS_ARL.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </Field>
                <Field label="EPS">
                  <CampoConSugerencias label="EPS" value={form.eps} sugerencias={EPS_SUGERIDAS} onChange={set('eps')} className={INPUT} />
                </Field>
                <Field label="AFP (fondo de pensiones)">
                  <select value={form.afp} onChange={(e) => set('afp')(e.target.value)} className={INPUT} aria-label="AFP">
                    <option value="">Elegir…</option>
                    {AFPS_ARL.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </Field>
                <Field label="Honorarios mensuales">
                  <CurrencyInput value={form.honorarios} onChange={set('honorarios')} className={`${INPUT} pl-6`} />
                </Field>
                <Field label="Correo electrónico"><input type="email" value={form.correo} onChange={(e) => set('correo')(e.target.value)} className={INPUT} /></Field>
                <Field label="Celular"><input type="tel" value={form.celular} onChange={(e) => set('celular')(e.target.value)} className={INPUT} /></Field>
                <Field label="Celular 2"><input type="tel" value={form.celular2} onChange={(e) => set('celular2')(e.target.value)} className={INPUT} /></Field>
                <Field label="Dirección de residencia" wide>
                  <input value={form.direccion} onChange={(e) => set('direccion')(e.target.value)} placeholder="Calle 10 # 5-20, barrio" className={INPUT} />
                </Field>
                <Field label="Municipio de residencia" wide>
                  {catalogos ? (
                    <MunicipioSelect value={form.municipioResidencia} catalogos={catalogos} disabled={false} onChange={set('municipioResidencia')} label="Municipio de residencia" />
                  ) : <input disabled placeholder="Cargando municipios…" className={INPUT} />}
                </Field>
                <Field label="Cargo">
                  <CampoConSugerencias label="Cargo" value={form.cargo} sugerencias={cargos} onChange={set('cargo')} className={INPUT} />
                </Field>
                <Field label="Municipio donde labora">
                  <CampoConSugerencias label="Municipio donde labora" value={form.municipio} sugerencias={municipios} onChange={set('municipio')} className={INPUT} />
                </Field>
                <Field label="Actividad económica propia (7 dígitos)">
                  <input inputMode="numeric" maxLength={7} value={form.actividadEconomica} onChange={(e) => set('actividadEconomica')(e.target.value.replace(/\D/g, ''))} placeholder="Vacío = la de la empresa contratante" className={INPUT} />
                </Field>
              </Section>

              <Section title="Proceso de contratación" hidden={tab !== 'contratacion'}>
                <Field label="Solicitud de documentos al personal"><DateInput value={form.fechaSolicitudDocumentos} onChange={set('fechaSolicitudDocumentos')} /></Field>
                <Field label="Documentos completos">
                  <ListaDesplegable label="Documentos completos" value={form.documentosCompletos} opciones={aOpciones(DOCUMENTOS_OPCIONES)} onChange={set('documentosCompletos')} className={INPUT} />
                </Field>
                <Field label="Solicitud a jurídica"><DateInput value={form.fechaSolicitudJuridica} onChange={set('fechaSolicitudJuridica')} /></Field>
                <Field label="Recepción de contrato enviado por jurídica"><DateInput value={form.fechaRecepcionContrato} onChange={set('fechaRecepcionContrato')} /></Field>
                <Field label="Fecha de inicio"><DateInput value={form.fechaInicio} onChange={set('fechaInicio')} /></Field>
                <Field label="Fecha de fin del contrato"><DateInput value={form.fechaFin} onChange={set('fechaFin')} /></Field>
                <Field label="Liquidación anticipada (si se liquida antes)"><DateInput value={form.fechaLiquidacion} onChange={set('fechaLiquidacion')} /></Field>
                <Field label="Motivo de la liquidación anticipada">
                  <input value={form.motivoLiquidacion} onChange={(e) => set('motivoLiquidacion')(e.target.value)} disabled={!form.fechaLiquidacion && !form.motivoLiquidacion} placeholder={form.fechaLiquidacion ? '¿Por qué se liquida antes?' : 'Primero la fecha de liquidación'} className={INPUT} />
                </Field>
                <PrevisionCuentas fechaInicio={form.fechaInicio} fechaFin={form.fechaFin} fechaLiquidacion={form.fechaLiquidacion} lleva={contratista ? contratista.cuentas.length : null} />
                <Field label="Motivo de prórroga o terminación anticipada (si vas a cambiar las fechas)" wide>
                  <textarea
                    rows={2}
                    value={motivoCambioFechas}
                    onChange={(e) => { setIsDirty(true); setNotice(''); setMotivoCambioFechas(e.target.value); }}
                    placeholder="Ej.: Otrosí No. 1, se amplía el contrato un mes más."
                    className={INPUT}
                  />
                </Field>
                {contratista && (
                  <HistorialContrato
                    contratistaId={contratista.id}
                    version={[contratista.fechaInicio, contratista.fechaFin, contratista.fechaLiquidacion, contratista.motivoLiquidacion].join('|')}
                    canDelete={canDelete}
                  />
                )}
              </Section>
            </fieldset>
          </form>}

          {!verCuentas && contratista && tab === 'checklist' && (
            <>
              <ChecklistContratista contratista={contratista} canEdit={canEdit && !isSaving} onChanged={onChanged} />
              <ObservacionesContratista contratistaId={contratista.id} canEdit={canEdit && !isSaving} canDelete={canDelete} />
            </>
          )}

          {verCuentas && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Cuentas de cobro</h4>
                {canEdit && !editing && (
                  <button
                    type="button"
                    onClick={() => { setNotice(''); setEditing({ id: null, form: { periodo: todayIso().slice(0, 7) } }); }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" /> Agregar cuenta
                  </button>
                )}
              </div>

              {editing && !editing.id && (
                <CuentaEditor initial={{ ...EMPTY_CUENTA, ...editing.form }} contratista={contratista} numero={null} foco="" isSaving={isSaving} onTouched={() => setCuentaTouched(true)} onCancel={() => setEditing(null)} onSave={(cuenta) => handleSaveCuenta(null, cuenta)} />
              )}
              {contratista.cuentas.length === 0 && !editing && <p className="text-xs text-slate-500">Aún no tiene cuentas de cobro.</p>}

              {contratista.cuentas.map((cuenta, i) => (
                editing?.id === cuenta.id ? (
                  <CuentaEditor
                    key={cuenta.id}
                    contratista={contratista}
                    guardada={cuenta}
                    canDelete={canDelete}
                    onChanged={onChanged}
                    numero={cuenta.numero}
                    initial={{ ...pickForm(EMPTY_CUENTA, cuenta), ...editing.form }}
                    foco={editing.foco ?? ''}
                    isSaving={isSaving}
                    onTouched={() => setCuentaTouched(true)}
                    onCancel={() => setEditing(null)}
                    onSave={(next) => handleSaveCuenta(cuenta.id, next)}
                  />
                ) : (
                  <CuentaTimeline
                    key={cuenta.id}
                    contratista={contratista}
                    cuenta={cuenta}
                    canEdit={canEdit && !editing && !isSaving}
                    canDelete={canDelete}
                    defaultOpen={i === 0}
                    onEdit={(next, foco) => { setNotice(''); setEditing({ id: cuenta.id, form: next, foco }); }}
                    onDelete={() => void handleDeleteCuenta(cuenta)}
                    onChanged={onChanged}
                  />
                )
              ))}
            </section>
          )}
        </div>

        {(canEdit || verCuentas) && (
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-5 py-3">
            {contratista && canDelete && !verCuentas ? (
              <button type="button" onClick={handleDelete} disabled={isSaving} className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700 disabled:opacity-50">
                <Trash2 className="h-3.5 w-3.5" /> Eliminar persona
              </button>
            ) : <span />}
            <div className="flex gap-2">
              {verCuentas
                ? <button type="button" onClick={handleClose} className="inline-flex items-center gap-1.5 rounded-md bg-[#d9534f] px-4 py-2 text-sm! font-bold! text-white hover:bg-[#c9302c]"><Reply className="h-4 w-4" /> Cerrar</button>
                : <button type="button" onClick={handleClose} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">Cerrar</button>}
              {!verCuentas && <button type="submit" form="contratista-form" disabled={isSaving || (contratista !== null && !isDirty)} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                {contratista ? 'Guardar datos' : 'Crear contratista'}
              </button>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const Section: React.FC<{ title: string; hidden: boolean; children: React.ReactNode }> = ({ title, hidden, children }) => (
  <section className={hidden ? 'hidden' : 'space-y-2.5'}>
    <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{title}</h4>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
  </section>
);
