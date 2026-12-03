import React, { useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { CurrencyInput } from '../common/CurrencyInput';
import {
  Contratista, CuentaCobro, DOCUMENTOS_OPCIONES, ESTADOS_CUENTA, ESTADO_STYLE,
  cambioDeEstado, contratacionRequest, fmtDate, fmtPeriodo, fullName, todayIso,
} from './contratacionShared';

const INPUT = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-teal-600 disabled:bg-slate-50 disabled:text-slate-500';

const EMPTY_PERSONA = {
  nombres: '', apellidos: '', cedula: '', celular: '', celular2: '', cargo: '', municipio: '', honorarios: '',
  fechaSolicitudDocumentos: '', documentosCompletos: 'Pendiente', fechaSolicitudJuridica: '', fechaRecepcionContrato: '',
  numeroContrato: '', fechaInicio: '', observaciones: '',
};
type PersonaForm = typeof EMPTY_PERSONA;

const EMPTY_CUENTA = {
  periodo: '', estado: 'Pendiente por radicar', fechaRecepcion: '', fechaDevolucion: '', motivoDevolucion: '',
  fechaRecepcionCorregida: '', fechaAprobacion: '', fechaEnvioPago: '', observaciones: '',
};
type CuentaForm = typeof EMPTY_CUENTA;

function pickForm<T extends Record<string, string>>(empty: T, source: object): T {
  return Object.fromEntries(Object.keys(empty).map((key) => [key, String((source as any)[key] ?? '')])) as T;
}

export interface CuentaDraft { id: string | null; form: Partial<CuentaForm> }

interface ContratistaDrawerProps {
  contratista: Contratista | null; // null = persona nueva
  projectId: string;
  canEdit: boolean;
  cargos: string[];
  municipios: string[];
  initialCuenta?: CuentaDraft; // abre directo una cuenta en edición
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export const ContratistaDrawer: React.FC<ContratistaDrawerProps> = ({
  contratista, projectId, canEdit, cargos, municipios, initialCuenta, onClose, onChanged,
}) => {
  const [form, setForm] = useState<PersonaForm>(contratista ? pickForm(EMPTY_PERSONA, contratista) : EMPTY_PERSONA);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<CuentaDraft | null>(initialCuenta ?? null);

  const set = (key: keyof PersonaForm) => (value: string) => {
    setIsDirty(true);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleClose = () => {
    if ((isDirty || editing) && !window.confirm('Hay cambios sin guardar. ¿Cerrar de todas formas?')) return;
    onClose();
  };

  const run = async (action: () => Promise<unknown>) => {
    setIsSaving(true);
    setError('');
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
    const data = { ...form, honorarios: form.honorarios === '' ? null : Number(form.honorarios) };
    const saved = await run(async () => {
      await (contratista
        ? contratacionRequest('PATCH', {}, { kind: 'contratista', id: Number(contratista.id), data })
        : contratacionRequest('POST', {}, { kind: 'contratista', data: { ...data, projectId: Number(projectId) } }));
      await onChanged();
    });
    if (!saved) return;
    setIsDirty(false);
    if (!editing) onClose();
  };

  const handleDelete = async () => {
    if (!contratista || !window.confirm(`¿Eliminar a ${fullName(contratista)} y sus ${contratista.cuentas.length} cuenta(s) de cobro? Esta acción no se puede deshacer.`)) return;
    const deleted = await run(async () => {
      await contratacionRequest('DELETE', { kind: 'contratista', id: contratista.id });
      await onChanged();
    });
    if (deleted) onClose();
  };

  const handleSaveCuenta = async (id: string | null, cuenta: CuentaForm) => {
    if (!contratista) return;
    const saved = await run(async () => {
      await (id
        ? contratacionRequest('PATCH', {}, { kind: 'contratacionCuenta', id: Number(id), data: cuenta })
        : contratacionRequest('POST', {}, { kind: 'contratacionCuenta', data: { ...cuenta, contratistaId: Number(contratista.id) } }));
      await onChanged();
    });
    if (saved) setEditing(null);
  };

  const handleDeleteCuenta = async (cuenta: CuentaCobro) => {
    if (!window.confirm(`¿Eliminar la cuenta de ${fmtPeriodo(cuenta.periodo)}? Esta acción no se puede deshacer.`)) return;
    await run(async () => {
      await contratacionRequest('DELETE', { kind: 'contratacionCuenta', id: cuenta.id });
      await onChanged();
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label={contratista ? fullName(contratista) : 'Nuevo contratista'}>
      <button type="button" className="flex-1 cursor-default" onClick={handleClose} aria-label="Cerrar ficha" tabIndex={-1} />
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900">{contratista ? fullName(contratista) : 'Nuevo contratista'}</h3>
            <p className="truncate text-[11px] text-slate-500">
              {contratista ? `No. ${contratista.numero} · ${contratista.cargo || 'Sin cargo'} · ${contratista.municipio || 'Sin municipio'}` : 'Las cuentas de cobro se agregan después de guardar.'}
            </p>
          </div>
          <button type="button" onClick={handleClose} aria-label="Cerrar" className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700" role="alert">{error}</p>}

          <form id="contratista-form" onSubmit={handleSave} className="space-y-6">
            <fieldset disabled={!canEdit || isSaving} className="space-y-6">
              <Section title="Datos del contratista">
                <Field label="Nombres *"><input required value={form.nombres} onChange={(e) => set('nombres')(e.target.value)} className={INPUT} /></Field>
                <Field label="Apellidos"><input value={form.apellidos} onChange={(e) => set('apellidos')(e.target.value)} className={INPUT} /></Field>
                <Field label="No. de cédula"><input inputMode="numeric" value={form.cedula} onChange={(e) => set('cedula')(e.target.value)} className={INPUT} /></Field>
                <Field label="Honorarios mensuales">
                  <CurrencyInput value={form.honorarios} onChange={set('honorarios')} className={`${INPUT} pl-6`} />
                </Field>
                <Field label="Celular"><input type="tel" value={form.celular} onChange={(e) => set('celular')(e.target.value)} className={INPUT} /></Field>
                <Field label="Celular 2"><input type="tel" value={form.celular2} onChange={(e) => set('celular2')(e.target.value)} className={INPUT} /></Field>
                <Field label="Cargo">
                  <input list="contratacion-cargos" value={form.cargo} onChange={(e) => set('cargo')(e.target.value)} className={INPUT} />
                  <datalist id="contratacion-cargos">{cargos.map((c) => <option key={c} value={c} />)}</datalist>
                </Field>
                <Field label="Municipio">
                  <input list="contratacion-municipios" value={form.municipio} onChange={(e) => set('municipio')(e.target.value)} className={INPUT} />
                  <datalist id="contratacion-municipios">{municipios.map((m) => <option key={m} value={m} />)}</datalist>
                </Field>
              </Section>

              <Section title="Proceso de contratación">
                <Field label="Solicitud de documentos al personal"><DateInput value={form.fechaSolicitudDocumentos} onChange={set('fechaSolicitudDocumentos')} /></Field>
                <Field label="Documentos completos">
                  <select value={form.documentosCompletos} onChange={(e) => set('documentosCompletos')(e.target.value)} className={INPUT}>
                    {DOCUMENTOS_OPCIONES.map((o) => <option key={o}>{o}</option>)}
                  </select>
                </Field>
                <Field label="Solicitud a jurídica"><DateInput value={form.fechaSolicitudJuridica} onChange={set('fechaSolicitudJuridica')} /></Field>
                <Field label="Recepción de contrato enviado por jurídica"><DateInput value={form.fechaRecepcionContrato} onChange={set('fechaRecepcionContrato')} /></Field>
                <Field label="No. de contrato"><input value={form.numeroContrato} onChange={(e) => set('numeroContrato')(e.target.value)} className={INPUT} /></Field>
                <Field label="Fecha de inicio"><DateInput value={form.fechaInicio} onChange={set('fechaInicio')} /></Field>
                <Field label="Observaciones contratación" wide>
                  <textarea rows={2} value={form.observaciones} onChange={(e) => set('observaciones')(e.target.value)} className={INPUT} />
                </Field>
              </Section>
            </fieldset>
          </form>

          {contratista && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Cuentas de cobro</h4>
                {canEdit && !editing && (
                  <button
                    type="button"
                    onClick={() => setEditing({ id: null, form: { periodo: todayIso().slice(0, 7) } })}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" /> Agregar cuenta
                  </button>
                )}
              </div>

              {editing && !editing.id && (
                <CuentaEditor initial={{ ...EMPTY_CUENTA, ...editing.form }} isSaving={isSaving} onCancel={() => setEditing(null)} onSave={(cuenta) => handleSaveCuenta(null, cuenta)} />
              )}
              {contratista.cuentas.length === 0 && !editing && <p className="text-xs text-slate-500">Aún no tiene cuentas de cobro.</p>}

              {contratista.cuentas.map((cuenta) => (
                editing?.id === cuenta.id ? (
                  <CuentaEditor
                    key={cuenta.id}
                    initial={{ ...pickForm(EMPTY_CUENTA, cuenta), ...editing.form }}
                    isSaving={isSaving}
                    onCancel={() => setEditing(null)}
                    onSave={(next) => handleSaveCuenta(cuenta.id, next)}
                  />
                ) : (
                  <article key={cuenta.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-slate-900">No. {cuenta.numero} · {fmtPeriodo(cuenta.periodo)}</p>
                      <div className="flex items-center gap-2">
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ESTADO_STYLE[cuenta.estado]}`}>{cuenta.estado}</span>
                        {canEdit && !editing && (
                          <>
                            <button type="button" onClick={() => setEditing({ id: cuenta.id, form: {} })} aria-label={`Editar cuenta de ${fmtPeriodo(cuenta.periodo)}`} className="text-slate-400 hover:text-teal-700"><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => handleDeleteCuenta(cuenta)} disabled={isSaving} aria-label={`Eliminar cuenta de ${fmtPeriodo(cuenta.periodo)}`} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                          </>
                        )}
                      </div>
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
                      {([
                        ['Recepción', cuenta.fechaRecepcion], ['Devolución', cuenta.fechaDevolucion], ['Recibida corregida', cuenta.fechaRecepcionCorregida],
                        ['Aprobación', cuenta.fechaAprobacion], ['Envío a pago', cuenta.fechaEnvioPago],
                      ] as [string, string | null][]).map(([label, value]) => (
                        <div key={label}><dt className="text-[10px] text-slate-500">{label}</dt><dd className="text-slate-800">{fmtDate(value)}</dd></div>
                      ))}
                    </dl>
                    {cuenta.motivoDevolucion && <p className="mt-2 text-rose-700"><strong>Motivo de devolución:</strong> {cuenta.motivoDevolucion}</p>}
                    {cuenta.observaciones && <p className="mt-2 text-slate-600"><strong>Observaciones:</strong> {cuenta.observaciones}</p>}
                  </article>
                )
              ))}
            </section>
          )}
        </div>

        {canEdit && (
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-5 py-3">
            {contratista ? (
              <button type="button" onClick={handleDelete} disabled={isSaving} className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700 disabled:opacity-50">
                <Trash2 className="h-3.5 w-3.5" /> Eliminar persona
              </button>
            ) : <span />}
            <div className="flex gap-2">
              <button type="button" onClick={handleClose} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">Cerrar</button>
              <button type="submit" form="contratista-form" disabled={isSaving || (contratista !== null && !isDirty)} className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50">
                {contratista ? 'Guardar datos' : 'Crear contratista'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const CuentaEditor: React.FC<{ initial: CuentaForm; isSaving: boolean; onCancel: () => void; onSave: (cuenta: CuentaForm) => void }> = ({ initial, isSaving, onCancel, onSave }) => {
  const [form, setForm] = useState<CuentaForm>(initial);
  const set = (key: keyof CuentaForm) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onSave(form); }}
      className="rounded-xl border border-teal-200 bg-teal-50/30 p-3"
    >
      <fieldset disabled={isSaving} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Mes de la cuenta *"><input type="month" required value={form.periodo} onChange={(e) => set('periodo')(e.target.value)} className={INPUT} /></Field>
        <Field label="Estado de la cuenta">
          <select
            value={form.estado}
            onChange={(e) => setForm((prev) => ({ ...prev, ...(cambioDeEstado(prev, e.target.value) as Partial<CuentaForm>) }))}
            className={INPUT}
          >
            {ESTADOS_CUENTA.map((o) => <option key={o}>{o}</option>)}
          </select>
        </Field>
        <Field label="Recepción de la cuenta"><DateInput value={form.fechaRecepcion} onChange={set('fechaRecepcion')} /></Field>
        <Field label="Devolución con observaciones"><DateInput value={form.fechaDevolucion} onChange={set('fechaDevolucion')} /></Field>
        <Field label="Observaciones / motivo de devolución" wide>
          <textarea rows={2} value={form.motivoDevolucion} onChange={(e) => set('motivoDevolucion')(e.target.value)} className={INPUT} />
        </Field>
        <Field label="Recepción de la cuenta corregida"><DateInput value={form.fechaRecepcionCorregida} onChange={set('fechaRecepcionCorregida')} /></Field>
        <Field label="Aprobación"><DateInput value={form.fechaAprobacion} onChange={set('fechaAprobacion')} /></Field>
        <Field label="Envío a pago"><DateInput value={form.fechaEnvioPago} onChange={set('fechaEnvioPago')} /></Field>
        <Field label="Observaciones cuenta de cobro" wide>
          <textarea rows={2} value={form.observaciones} onChange={(e) => set('observaciones')(e.target.value)} className={INPUT} />
        </Field>
      </fieldset>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Cancelar</button>
        <button type="submit" disabled={isSaving} className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50">Guardar cuenta</button>
      </div>
    </form>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2.5">
    <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{title}</h4>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
  </section>
);

const Field: React.FC<{ label: string; wide?: boolean; children: React.ReactNode }> = ({ label, wide, children }) => (
  <label className={`block space-y-1 ${wide ? 'sm:col-span-2' : ''}`}>
    <span className="text-[11px] font-semibold text-slate-600">{label}</span>
    {children}
  </label>
);

const DateInput: React.FC<{ value: string; onChange: (value: string) => void }> = ({ value, onChange }) => (
  <input type="date" min="2000-01-01" max="2100-12-31" value={value} onChange={(e) => onChange(e.target.value)} className={INPUT} />
);
