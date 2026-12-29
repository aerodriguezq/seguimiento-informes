import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, ExternalLink, FileText, FolderOpen, Image as ImageIcon, Loader2, Plus, Reply, ScanText, Trash2, X } from 'lucide-react';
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
import { datosDeRut } from './rut';

const EMPTY_PERSONA = {
  nombres: '', apellidos: '', cedula: '', tipoDocumento: '', celular: '', celular2: '', cargo: '', municipio: '', eps: '', fechaExpedicionCedula: '', honorarios: '',
  fechaNacimiento: '', sexo: '', correo: '', direccion: '', municipioResidencia: '', afp: '', actividadEconomica: '',
  fechaSolicitudDocumentos: '', documentosCompletos: 'Pendiente', fechaSolicitudJuridica: '', fechaRecepcionContrato: '',
  numeroContrato: '', fechaInicio: '', fechaFin: '', fechaLiquidacion: '', motivoLiquidacion: '', carpetaDrive: '',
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

  // Lo que el RUT trae y acá no se pudo leer, se deja como estaba: no se
  // adivina y no se borra lo que ya había (ver datosDeRut).
  const aplicarDatosRut = (datos: { direccion: string | null; correo: string | null; municipioResidencia: string | null }) => {
    const campos = Object.entries(datos).filter(([, v]) => v !== null) as [keyof PersonaForm, string][];
    if (!campos.length) { setNotice('El RUT no trajo ningún dato nuevo que no se pudiera leer ya.'); return; }
    setIsDirty(true);
    setForm((prev) => ({ ...prev, ...Object.fromEntries(campos) }));
    setNotice(`Se aplicaron ${campos.length} dato(s) del RUT. Revísalos y guarda.`);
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
      <div className={`relative flex w-full flex-col bg-white shadow-2xl ${verCuentas ? 'max-h-full max-w-5xl rounded-lg' : 'h-full max-w-4xl'}`}>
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
              <section className={tab !== 'datos' ? 'hidden' : 'space-y-3'}>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Datos del contratista</h4>
                <Subseccion title="Identificación">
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
                </Subseccion>

                <Subseccion title="Contacto y residencia">
                  <Field label="Correo electrónico"><input type="email" value={form.correo} onChange={(e) => set('correo')(e.target.value)} className={INPUT} /></Field>
                  <Field label="Celular"><input type="tel" value={form.celular} onChange={(e) => set('celular')(e.target.value)} className={INPUT} /></Field>
                  <Field label="Celular 2"><input type="tel" value={form.celular2} onChange={(e) => set('celular2')(e.target.value)} className={INPUT} /></Field>
                  <Field label="Dirección de residencia">
                    <input value={form.direccion} onChange={(e) => set('direccion')(e.target.value)} placeholder="Calle 10 # 5-20, barrio" className={INPUT} />
                  </Field>
                  <Field label="Municipio de residencia" wide>
                    {catalogos ? (
                      <MunicipioSelect value={form.municipioResidencia} catalogos={catalogos} disabled={false} onChange={set('municipioResidencia')} label="Municipio de residencia" />
                    ) : <input disabled placeholder="Cargando municipios…" className={INPUT} />}
                  </Field>
                  <Field label="Carpeta de Drive (sus documentos y cuentas de cobro)" wide>
                    <div className="flex gap-2">
                      <input
                        value={form.carpetaDrive}
                        onChange={(e) => set('carpetaDrive')(e.target.value)}
                        placeholder="https://drive.google.com/drive/folders/…"
                        className={INPUT}
                      />
                      {form.carpetaDrive && (
                        <a
                          href={form.carpetaDrive}
                          target="_blank"
                          rel="noreferrer"
                          title="Abrir la carpeta en Drive"
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-xs! font-semibold! text-slate-700 hover:bg-slate-50"
                        >
                          <FolderOpen className="h-3.5 w-3.5" /> Abrir
                        </a>
                      )}
                    </div>
                  </Field>
                </Subseccion>

                <Subseccion title="Laboral y seguridad social">
                  <Field label="Cargo">
                    <CampoConSugerencias label="Cargo" value={form.cargo} sugerencias={cargos} onChange={set('cargo')} className={INPUT} />
                  </Field>
                  <Field label="Municipio donde labora">
                    <CampoConSugerencias label="Municipio donde labora" value={form.municipio} sugerencias={municipios} onChange={set('municipio')} className={INPUT} />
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
                  <Field label="Actividad económica propia (7 dígitos)">
                    <input inputMode="numeric" maxLength={7} value={form.actividadEconomica} onChange={(e) => set('actividadEconomica')(e.target.value.replace(/\D/g, ''))} placeholder="Vacío = la de la empresa contratante" className={INPUT} />
                  </Field>
                </Subseccion>
              </section>

              <section className={tab !== 'contratacion' ? 'hidden' : 'space-y-3'}>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Proceso de contratación</h4>
                <Subseccion title="Trámite de documentos">
                  <Field label="Solicitud de documentos al personal"><DateInput value={form.fechaSolicitudDocumentos} onChange={set('fechaSolicitudDocumentos')} /></Field>
                  <Field label="Documentos completos">
                    <ListaDesplegable label="Documentos completos" value={form.documentosCompletos} opciones={aOpciones(DOCUMENTOS_OPCIONES)} onChange={set('documentosCompletos')} className={INPUT} />
                  </Field>
                  <Field label="Solicitud a jurídica"><DateInput value={form.fechaSolicitudJuridica} onChange={set('fechaSolicitudJuridica')} /></Field>
                  <Field label="Recepción de contrato enviado por jurídica"><DateInput value={form.fechaRecepcionContrato} onChange={set('fechaRecepcionContrato')} /></Field>
                </Subseccion>
                <Subseccion title="Vigencia del contrato">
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
                </Subseccion>
                {contratista && (
                  <HistorialContrato
                    contratistaId={contratista.id}
                    version={[contratista.fechaInicio, contratista.fechaFin, contratista.fechaLiquidacion, contratista.motivoLiquidacion].join('|')}
                    canDelete={canDelete}
                  />
                )}
              </section>
            </fieldset>
          </form>}

          {/* Fuera del formulario: verlos no es una acción de edición, así que
              no debe quedar deshabilitado cuando no se puede editar la ficha. */}
          {!verCuentas && contratista && tab === 'datos' && (
            <DocumentosGeneralesContratista contratistaId={contratista.id} carpetaDrive={contratista.carpetaDrive} catalogos={catalogos} canEdit={canEdit} onAutocompletar={aplicarDatosRut} />
          )}

          {!verCuentas && contratista && tab === 'checklist' && (
            <>
              <ChecklistContratista contratista={contratista} canEdit={canEdit && !isSaving} onChanged={onChanged} />
              <ObservacionesContratista contratistaId={contratista.id} canEdit={canEdit && !isSaving} canDelete={canDelete} onChanged={onChanged} />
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

// Agrupa los campos de una pestaña en bloques: cada uno, su propia tarjeta
// opaca, para que no se vean como una sola lista larga.
const Subseccion: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="rounded-lg border border-slate-200 bg-slate-100/80 p-3">
    <h5 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-blue-900">{title}</h5>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
  </div>
);

interface DocumentoGeneral {
  cuentaId: string | null; fileId: string; nombre: string; mimeType: string; tamano: number | null; enlace: string;
  tipo: string | null; manual: boolean; leido: boolean; error: string; sePuedeVer: boolean;
}

const esImagen = (mimeType: string) => mimeType.startsWith('image/');

// Cédula, RUT, certificación bancaria... los documentos generales del
// contratista (viven en su carpeta de Drive, no en la de una cuenta en
// particular): se ven aquí, desde su ficha, sin tener que entrar a ninguna
// cuenta de cobro.
interface DocumentosGeneralesProps {
  contratistaId: string;
  carpetaDrive: string;
  catalogos: CatalogosArl | null;
  canEdit: boolean;
  onAutocompletar: (datos: { direccion: string | null; correo: string | null; municipioResidencia: string | null }) => void;
}

const DocumentosGeneralesContratista: React.FC<DocumentosGeneralesProps> = ({ contratistaId, carpetaDrive, catalogos, canEdit, onAutocompletar }) => {
  const [documentos, setDocumentos] = useState<DocumentoGeneral[] | null>(null);
  const [error, setError] = useState('');
  const [leyendo, setLeyendo] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    setDocumentos(null);
    setError('');
    contratacionRequest<DocumentoGeneral[]>('GET', { kind: 'contratistaDocumentosGenerales', contratistaId })
      .then((data) => { if (vivo) setDocumentos(data); })
      .catch((e) => { if (vivo) setError(e instanceof Error ? e.message : 'No fue posible cargar los documentos generales.'); });
    return () => { vivo = false; };
  }, [contratistaId]);

  // Para quien todavía no tiene ninguna cuenta vinculada: lee directo de
  // contratistas.carpeta_drive (ver revisarCarpetaContratista).
  const leer = async () => {
    setLeyendo(true);
    setError('');
    try {
      setDocumentos(await contratacionRequest<DocumentoGeneral[]>('POST', {}, { kind: 'contratistaDocumentosGenerales', data: { contratistaId } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No fue posible leer la carpeta de Drive.');
    } finally {
      setLeyendo(false);
    }
  };

  const doc = documentos?.find((d) => d.fileId === abierto) ?? null;

  if (documentos === null) return <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando documentos generales…</p>;
  if (documentos.length === 0 && !carpetaDrive) return null; // nada vinculado todavía: no hay nada que mostrar aquí

  const botonLeer = canEdit && carpetaDrive && (
    <button type="button" onClick={leer} disabled={leyendo} className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-0.5 text-[11px]! font-semibold! text-indigo-800 hover:bg-indigo-50 disabled:opacity-50">
      {leyendo ? <Loader2 className="h-3 w-3 animate-spin" /> : <ScanText className="h-3 w-3" />} {leyendo ? 'Leyendo…' : documentos.length ? 'Releer la carpeta' : 'Leer la carpeta de Drive'}
    </button>
  );

  return (
    <section className="mt-3 space-y-1.5 border-t border-blue-100 pt-3" aria-label="Documentos generales del contratista">
      <h4 className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-indigo-800">
        <span className="flex items-center gap-1"><FolderOpen className="h-3.5 w-3.5" /> Documentos generales (cédula, RUT, certificación bancaria…)</span>
        {botonLeer}
      </h4>
      {error && <p className="text-[11px] text-rose-700" role="alert">{error}</p>}
      {documentos.length === 0 ? (
        <p className="text-[11px] text-slate-500">Todavía no se ha leído su carpeta de Drive.</p>
      ) : (
        <>
          <p className="text-[11px] text-slate-500">Vienen de la carpeta de Drive del contratista, comunes a todas sus cuentas de cobro.</p>
          <ul className="divide-y divide-slate-100 rounded-md border border-indigo-100 bg-indigo-50/40">
            {documentos.map((d) => (
              <li key={d.fileId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5">
                <button type="button" onClick={() => setAbierto(d.fileId)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs! text-slate-700 hover:text-blue-700" title="Ver documento">
                  {esImagen(d.mimeType) ? <ImageIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" /> : <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                  <span className="truncate">{d.nombre}</span>
                </button>
                {!d.leido && !d.manual
                  ? <span className="inline-flex items-center gap-1 text-[11px] text-slate-500"><Loader2 className="h-3 w-3 animate-spin" /> Por leer</span>
                  : <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">{d.tipo}{d.manual ? ' ✎' : ''}</span>}
                {d.error && <span className="basis-full text-[11px] text-amber-700">{d.error}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {doc && (
        <VisorDocumentoGeneral
          doc={doc}
          contratistaId={contratistaId}
          catalogos={catalogos}
          canEdit={canEdit}
          onAutocompletar={onAutocompletar}
          onClose={() => setAbierto(null)}
        />
      )}
    </section>
  );
};

interface VisorGeneralProps {
  doc: DocumentoGeneral;
  contratistaId: string;
  catalogos: CatalogosArl | null;
  canEdit: boolean;
  onAutocompletar: (datos: { direccion: string | null; correo: string | null; municipioResidencia: string | null }) => void;
  onClose: () => void;
}

const VisorDocumentoGeneral: React.FC<VisorGeneralProps> = ({ doc, contratistaId, catalogos, canEdit, onAutocompletar, onClose }) => {
  const [archivo, setArchivo] = useState<{ url: string; tipo: string } | null>(null);
  const [errorArchivo, setErrorArchivo] = useState('');
  const [texto, setTexto] = useState<string | null>(null);
  const [verTexto, setVerTexto] = useState(false);
  const cerrarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { cerrarRef.current?.focus(); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setArchivo(null);
    setErrorArchivo('');
    if (!doc.sePuedeVer) return;
    let cancelado = false;
    let objectUrl = '';
    (async () => {
      try {
        const params = doc.cuentaId
          ? { kind: 'contratacionArchivo', cuentaId: doc.cuentaId, fileId: doc.fileId }
          : { kind: 'contratistaDocumentoArchivo', contratistaId, fileId: doc.fileId };
        const response = await fetch(`/api/catalogs?${new URLSearchParams(params)}`);
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.errors?.[0] || 'No fue posible abrir el archivo.');
        }
        const blob = await response.blob();
        if (cancelado) return;
        objectUrl = URL.createObjectURL(blob);
        setArchivo({ url: objectUrl, tipo: blob.type });
      } catch (e) {
        if (!cancelado) setErrorArchivo(e instanceof Error ? e.message : 'No fue posible abrir el archivo.');
      }
    })();
    return () => { cancelado = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [doc.cuentaId, doc.fileId, doc.sePuedeVer, contratistaId]);

  const esRut = doc.tipo === 'RUT';
  // Para el RUT se trae el texto de una vez (no solo al abrir "ver texto
  // reconocido"): hace falta para ofrecer "Usar estos datos" sin un paso extra.
  useEffect(() => {
    if ((!verTexto && !esRut) || texto !== null || !doc.leido) return;
    const params = doc.cuentaId
      ? { kind: 'contratacionDocumentos', cuentaId: doc.cuentaId, fileId: doc.fileId }
      : { kind: 'contratistaDocumentosGenerales', contratistaId, fileId: doc.fileId };
    contratacionRequest<{ texto: string }>('GET', params)
      .then((data) => setTexto(data.texto))
      .catch((e) => setTexto(e instanceof Error ? `(${e.message})` : ''));
  }, [verTexto, esRut, texto, doc.leido, doc.cuentaId, doc.fileId, contratistaId]);

  // Al lado izquierdo de la ficha (que queda a la derecha): sin fondo oscuro
  // propio, para poder ver el documento y llenar los datos al mismo tiempo.
  return createPortal(
    <div className="fixed inset-y-0 left-0 z-[60] flex h-full w-full max-w-xl flex-col overflow-hidden border-r border-slate-200 bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label={doc.nombre}>
      <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800" title={doc.nombre}>{doc.nombre}</h3>
        {esRut && canEdit && (
          <button
            type="button"
            onClick={() => catalogos && texto && onAutocompletar(datosDeRut(texto, catalogos))}
            disabled={!catalogos || texto === null}
            title="Dirección, correo y municipio de residencia, tomados del RUT"
            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px]! font-semibold! text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
          >
            <ScanText className="h-3 w-3" /> {texto === null ? 'Leyendo el RUT…' : 'Usar estos datos'}
          </button>
        )}
        {doc.enlace && <a href={doc.enlace} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50"><ExternalLink className="h-3 w-3" /> Abrir en Drive</a>}
        <button ref={cerrarRef} type="button" onClick={onClose} aria-label="Cerrar visor" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 bg-slate-100">
          {!doc.sePuedeVer && (
            <p className="p-6 text-sm text-slate-600">Este formato no se puede mostrar aquí. {doc.enlace && <a href={doc.enlace} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">Ábrelo en Drive</a>}</p>
          )}
          {doc.sePuedeVer && !archivo && !errorArchivo && <p className="flex items-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Abriendo el archivo…</p>}
          {errorArchivo && <p className="p-6 text-sm text-rose-700">{errorArchivo} {doc.enlace && <a href={doc.enlace} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">Abrir en Drive</a>}</p>}
          {archivo && (archivo.tipo.startsWith('image/')
            ? <div className="h-full overflow-auto p-4"><img src={archivo.url} alt={doc.nombre} className="mx-auto max-w-full shadow" /></div>
            : <iframe src={archivo.url} title={doc.nombre} className="h-full w-full border-0" />)}
        </div>
        <div className="border-t border-slate-200 px-4 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <button type="button" onClick={() => setVerTexto((v) => !v)} disabled={!doc.leido} aria-expanded={verTexto} className="inline-flex items-center gap-1 text-xs! font-semibold! text-blue-700 hover:underline disabled:text-slate-400">
              <ScanText className="h-3.5 w-3.5" /> {verTexto ? 'Ocultar texto reconocido' : 'Ver texto reconocido'}
            </button>
            {doc.error && <span className="text-amber-700">{doc.error}</span>}
          </div>
          {verTexto && (
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-2.5 font-sans text-[11px] text-slate-700">
              {texto === null ? 'Cargando…' : texto || '(Sin texto)'}
            </pre>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
