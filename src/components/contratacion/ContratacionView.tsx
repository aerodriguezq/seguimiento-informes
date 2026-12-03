import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, Eye, FileSpreadsheet, Pencil, Plus, Receipt, Search, Trash2, Upload, UserCheck } from 'lucide-react';
import { Project } from '../../types';
import { useAuth } from '../../auth/AuthContext';
import {
  Contratista, CuentaCobro, RegresoGoogle, DOCUMENTOS_OPCIONES, DOCUMENTOS_STYLE, ESTADOS_CUENTA, ESTADO_STYLE,
  cambioDeEstado, camposFaltantes, contratacionRequest, cuentaVisible, fmtDate, fmtMoney, fmtPeriodo, fullName, normalizeText, todayIso,
} from './contratacionShared';
import { exportarExcel } from './contratacionExcel';
import { ContratistaDrawer, CuentaDraft, FichaTab } from './ContratistaDrawer';
import { ImportContratacionModal } from './ImportContratacionModal';

interface ContratacionViewProps {
  currentProject: Project | null;
  projects: Project[];
  enabledProjectIds: string[] | null; // null = aún cargando
  regresoGoogle: RegresoGoogle | null;
  onRegresoUsado: () => void;
}

type Tab = 'contratacion' | 'cuentas';
const SIN_CUENTA = 'Sin cuenta';
const TH = 'whitespace-nowrap px-3 py-2 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500';
const TD = 'px-3 py-2 align-top text-xs text-slate-700';

export const ContratacionView: React.FC<ContratacionViewProps> = ({ currentProject, projects, enabledProjectIds, regresoGoogle, onRegresoUsado }) => {
  const { canEdit, user } = useAuth();
  const editable = canEdit('contratacion');
  const projectId = currentProject?.id ?? '';
  const isEnabled = Boolean(enabledProjectIds?.includes(projectId));

  const [contratistas, setContratistas] = useState<Contratista[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<Tab>('contratacion');
  const [search, setSearch] = useState('');
  const [cargo, setCargo] = useState('');
  const [municipio, setMunicipio] = useState('');
  const [documentos, setDocumentos] = useState('');
  const [estado, setEstado] = useState('');
  const [periodo, setPeriodo] = useState(''); // '' = la más reciente de cada persona
  const [savingId, setSavingId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ id: string | null; tab?: FichaTab; cuenta?: CuentaDraft; notice?: string } | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isGenerateOpen, setIsGenerateOpen] = useState(false);
  const [generatePeriodo, setGeneratePeriodo] = useState(todayIso().slice(0, 7));

  // Descarta respuestas de un proyecto que ya no es el que está en pantalla.
  const projectRef = useRef(projectId);
  projectRef.current = projectId;

  const load = useCallback(async () => {
    if (!projectId || !isEnabled) return;
    try {
      const data = await contratacionRequest<Contratista[]>('GET', { kind: 'contratacion', projectId });
      if (projectRef.current !== projectId) return;
      setContratistas(data);
      setError('');
    } catch (err) {
      if (projectRef.current === projectId) setError(err instanceof Error ? err.message : 'No fue posible cargar el personal.');
    }
  }, [projectId, isEnabled]);

  useEffect(() => {
    setContratistas(null);
    setError('');
    setNotice('');
    setDrawer(null);
    setSearch('');
    setCargo('');
    setMunicipio('');
    setDocumentos('');
    setEstado('');
    setPeriodo('');
    void load();
  }, [load]);

  const all = contratistas ?? [];
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const cargos = useMemo(() => unique(all.map((c) => c.cargo)), [contratistas]);
  const municipios = useMemo(() => unique(all.map((c) => c.municipio)), [contratistas]);
  const periodos = useMemo(() => unique(all.flatMap((c) => c.cuentas.map((cuenta) => cuenta.periodo))).reverse(), [contratistas]);

  const estadoDe = (c: Contratista) => cuentaVisible(c, periodo)?.estado ?? SIN_CUENTA;
  const base = all.filter((c) => {
    if (cargo && c.cargo !== cargo) return false;
    if (municipio && c.municipio !== municipio) return false;
    if (tab === 'contratacion' && documentos && c.documentosCompletos !== documentos) return false;
    const query = normalizeText(search);
    return !query || normalizeText(`${fullName(c)} ${c.cedula} ${c.numeroContrato} ${c.celular} ${c.celular2}`).includes(query);
  });
  const visible = tab === 'cuentas' && estado ? base.filter((c) => estadoDe(c) === estado) : base;
  const countByEstado = (e: string) => base.filter((c) => estadoDe(c) === e).length;

  const aprobadas = all.filter((c) => ['Aprobada', 'Enviada a pago', 'Pagada'].includes(estadoDe(c))).length;
  const kpis: { label: string; value: string; hint: string }[] = [
    { label: 'Personal', value: String(all.length), hint: `${fmtMoney(all.reduce((sum, c) => sum + (c.honorarios ?? 0), 0))} al mes` },
    { label: 'Documentos completos', value: `${all.filter((c) => c.documentosCompletos === 'Sí').length} / ${all.length}`, hint: `${all.filter((c) => c.documentosCompletos === 'No').length} marcados en No` },
    { label: 'Contratos recibidos', value: `${all.filter((c) => c.fechaRecepcionContrato).length} / ${all.length}`, hint: `${all.filter((c) => c.fechaSolicitudJuridica && !c.fechaRecepcionContrato).length} en jurídica` },
    { label: 'Cuentas aprobadas', value: `${aprobadas} / ${all.length}`, hint: periodo ? fmtPeriodo(periodo) : 'Última cuenta de cada persona' },
    { label: 'Cuentas devueltas', value: String(all.filter((c) => estadoDe(c) === 'Devuelta con observaciones').length), hint: 'Esperando corrección' },
  ];

  const quickSave = async (id: string, body: Record<string, unknown>) => {
    setSavingId(id);
    setError('');
    try {
      await contratacionRequest('PATCH', {}, body);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible guardar el cambio.');
    } finally {
      setSavingId(null);
    }
  };

  const handleEstado = (c: Contratista, cuenta: CuentaCobro, next: string) => {
    const change = cambioDeEstado(cuenta, next);
    // Si al nuevo estado le faltan campos obligatorios, se abre la línea de
    // tiempo para completarlos antes de guardar.
    const [falta] = camposFaltantes({ ...cuenta, ...change });
    if (falta) {
      setDrawer({ id: c.id, cuenta: { id: cuenta.id, form: change as CuentaDraft['form'], foco: falta } });
      return;
    }
    void quickSave(cuenta.id, { kind: 'contratacionCuenta', id: Number(cuenta.id), data: change });
  };

  // Devuelve si se eliminó, para que la ficha sepa si seguir abierta.
  const handleDelete = async (c: Contratista): Promise<boolean> => {
    if (!window.confirm(`¿Eliminar a ${fullName(c)} y sus ${c.cuentas.length} cuenta(s) de cobro? Esta acción no se puede deshacer.`)) return false;
    setSavingId(c.id);
    setError('');
    setNotice('');
    try {
      await contratacionRequest('DELETE', { kind: 'contratista', id: c.id });
      setDrawer(null);
      await load();
      setNotice(`Se eliminó a ${fullName(c)}.`);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible eliminar a la persona.');
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const handleGenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingId('generate');
    setError('');
    try {
      const { created } = await contratacionRequest<{ created: number }>('POST', {}, {
        kind: 'contratacionGenerar',
        data: { projectId: Number(projectId), periodo: generatePeriodo },
      });
      await load();
      setIsGenerateOpen(false);
      setTab('cuentas');
      setEstado('');
      if (created > 0) setPeriodo(generatePeriodo);
      setNotice(created > 0
        ? `Se abrieron ${created} cuenta(s) de ${fmtPeriodo(generatePeriodo)} como "Pendiente por radicar".`
        : `No había cuentas por abrir en ${fmtPeriodo(generatePeriodo)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible abrir las cuentas del mes.');
    } finally {
      setSavingId(null);
    }
  };

  const handleExport = async () => {
    try {
      await exportarExcel(all, periodo, currentProject?.name ?? 'proyecto');
    } catch {
      setError('No fue posible generar el Excel.');
    }
  };

  if (enabledProjectIds === null) {
    return <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-teal-600" />;
  }
  if (!isEnabled) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <p className="text-sm font-semibold text-slate-800">Contratación no está activada en este proyecto</p>
        <p className="mt-1 text-xs text-slate-500">
          {user.isAdmin ? 'Actívala con el interruptor "Contratación" en Detalle del Proyecto.' : 'Pídele a un administrador que la active desde el detalle del proyecto.'}
        </p>
      </div>
    );
  }

  const drawerContratista = drawer?.id ? all.find((c) => c.id === drawer.id) ?? null : null;
  const select = 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-teal-600 max-w-48';
  const secondary = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50';

  return (
    <div id="view-contratacion" className="mx-auto max-w-[96rem] space-y-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700"><UserCheck className="h-5 w-5" /></div>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900">Contratación</h2>
            <p className="mt-0.5 text-xs text-slate-500">Personal contratado y cuentas de cobro de {currentProject?.name}.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleExport} disabled={all.length === 0} className={secondary}><FileSpreadsheet className="h-3.5 w-3.5" /> Exportar</button>
          {editable && (
            <>
              <button type="button" onClick={() => setIsImportOpen(true)} className={secondary}><Upload className="h-3.5 w-3.5" /> Importar</button>
              <button type="button" onClick={() => setIsGenerateOpen((v) => !v)} disabled={all.length === 0} className={secondary}><CalendarPlus className="h-3.5 w-3.5" /> Abrir cuentas del mes</button>
              <button type="button" onClick={() => setDrawer({ id: null })} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800"><Plus className="h-3.5 w-3.5" /> Nuevo contratista</button>
            </>
          )}
        </div>
      </div>

      {isGenerateOpen && (
        <form onSubmit={handleGenerate} className="flex flex-wrap items-end gap-3 rounded-xl border border-teal-200 bg-teal-50/40 p-3 text-xs">
          <label className="space-y-1">
            <span className="block font-semibold text-slate-700">Mes</span>
            <input type="month" required value={generatePeriodo} onChange={(e) => setGeneratePeriodo(e.target.value)} className={select} />
          </label>
          <p className="min-w-48 flex-1 text-slate-600">Crea la cuenta "Pendiente por radicar" de ese mes para quien aún no la tenga. No toca las existentes ni a quien inicia después.</p>
          <button type="submit" disabled={savingId === 'generate'} className="rounded-lg bg-teal-700 px-3 py-1.5 font-bold text-white hover:bg-teal-800 disabled:opacity-50">Abrir cuentas</button>
        </form>
      )}

      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700" role="alert">{error}</p>}
      {notice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800" role="status">{notice}</p>}

      {contratistas !== null && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">{kpi.label}</p>
              <p className="mt-1 text-xl font-bold text-slate-900">{kpi.value}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">{kpi.hint}</p>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
          <div className="flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Vista">
            {([['contratacion', 'Proceso de contratación'], ['cuentas', 'Cuentas de cobro']] as [Tab, string][]).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === key ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{label}</button>
            ))}
          </div>
          <div className="relative w-full sm:w-56">
            <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre, cédula, contrato, celular…" aria-label="Buscar" className="w-full rounded-lg border border-slate-200 py-1.5 pl-7 pr-2 text-xs outline-none focus:border-teal-600" />
          </div>
          <select value={cargo} onChange={(e) => setCargo(e.target.value)} aria-label="Cargo" className={select}><option value="">Todos los cargos</option>{cargos.map((c) => <option key={c}>{c}</option>)}</select>
          <select value={municipio} onChange={(e) => setMunicipio(e.target.value)} aria-label="Municipio" className={select}><option value="">Todos los municipios</option>{municipios.map((m) => <option key={m}>{m}</option>)}</select>
          {tab === 'contratacion' ? (
            <select value={documentos} onChange={(e) => setDocumentos(e.target.value)} aria-label="Documentos completos" className={select}><option value="">Documentos: todos</option>{DOCUMENTOS_OPCIONES.map((o) => <option key={o}>{o}</option>)}</select>
          ) : (
            <select value={periodo} onChange={(e) => { setPeriodo(e.target.value); setEstado(''); }} aria-label="Mes" className={select}><option value="">Última cuenta</option>{periodos.map((p) => <option key={p} value={p}>{fmtPeriodo(p)}</option>)}</select>
          )}
          <span className="ml-auto text-[11px] text-slate-500">{visible.length} de {all.length}</span>
        </div>

        {tab === 'cuentas' && all.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-b border-slate-100 p-3">
            {[...ESTADOS_CUENTA, SIN_CUENTA].map((e) => {
              const count = countByEstado(e);
              if (count === 0 && estado !== e) return null;
              return (
                <button key={e} type="button" aria-pressed={estado === e} onClick={() => setEstado(estado === e ? '' : e)} className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${ESTADO_STYLE[e] ?? 'border-dashed border-slate-300 bg-white text-slate-500'} ${estado === e ? 'ring-2 ring-teal-600 ring-offset-1' : ''}`}>
                  {e} <span className="ml-1 font-mono">{count}</span>
                </button>
              );
            })}
          </div>
        )}

        {contratistas === null && !error && <div className="p-10"><div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-teal-600" /></div>}
        {contratistas !== null && visible.length === 0 && (
          <p className="p-10 text-center text-xs text-slate-500">
            {all.length === 0 ? 'Este proyecto aún no tiene personal. Impórtalo desde Google Sheets o Excel, o agrégalo a mano.' : 'Nadie coincide con los filtros.'}
          </p>
        )}

        {visible.length > 0 && (
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-50">
                <tr className="border-b border-slate-200">
                  <th className={`${TH} bg-slate-50 sm:sticky sm:left-0`}>Contratista</th>
                  <th className={TH}>Acciones</th>
                  <th className={TH}>Cargo / municipio</th>
                  {tab === 'contratacion' ? (
                    <>
                      <th className={TH}>Celular</th><th className={`${TH} text-right`}>Honorarios</th><th className={TH}>Solicitud docs.</th><th className={TH}>Docs. completos</th>
                      <th className={TH}>Solicitud jurídica</th><th className={TH}>Recepción contrato</th><th className={TH}>No. contrato</th><th className={TH}>Inicio</th><th className={TH}>Observaciones</th>
                    </>
                  ) : (
                    <>
                      <th className={TH}>Cuenta</th><th className={TH}>Estado</th><th className={TH}>Recepción</th><th className={TH}>Devolución</th><th className={TH}>Motivo devolución</th>
                      <th className={TH}>Corregida</th><th className={TH}>Aprobación</th><th className={TH}>Envío a pago</th><th className={TH}>Observaciones</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {visible.map((c) => {
                  const cuenta = cuentaVisible(c, periodo);
                  return (
                    <tr key={c.id} className="group border-b border-slate-100 hover:bg-slate-50">
                      <td className={`${TD} min-w-48 bg-white group-hover:bg-slate-50 sm:sticky sm:left-0 sm:z-10`}>
                        <button type="button" onClick={() => setDrawer({ id: c.id })} className="text-left font-semibold text-slate-900 hover:text-teal-700 hover:underline">{fullName(c)}</button>
                        <p className="text-[11px] text-slate-500">No. {c.numero} · {c.cedula ? `C.C. ${c.cedula}` : 'Sin cédula'}</p>
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => setDrawer({ id: c.id, tab: 'datos' })} aria-label={`${editable ? 'Editar' : 'Ver'} a ${fullName(c)}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-teal-500 hover:text-teal-800">
                            {editable ? <Pencil className="h-3 w-3" /> : <Eye className="h-3 w-3" />} <span className="text-[11px]">{editable ? 'Editar' : 'Ver'}</span>
                          </button>
                          <button type="button" onClick={() => setDrawer({ id: c.id, tab: 'cuentas' })} title="Cuentas de cobro" aria-label={`Cuentas de cobro de ${fullName(c)}`} className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-teal-500 hover:text-teal-800"><Receipt className="h-3 w-3" /></button>
                          {editable && (
                            <button type="button" onClick={() => void handleDelete(c)} disabled={savingId !== null} title="Eliminar" aria-label={`Eliminar a ${fullName(c)}`} className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-rose-300 hover:text-rose-600 disabled:opacity-50"><Trash2 className="h-3 w-3" /></button>
                          )}
                        </div>
                      </td>
                      <td className={`${TD} min-w-44`}>{c.cargo || '—'}<p className="text-[11px] text-slate-500">{c.municipio || '—'}</p></td>
                      {tab === 'contratacion' ? (
                        <>
                          <td className={`${TD} whitespace-nowrap`}>{c.celular || '—'}{c.celular2 && <p className="text-[11px] text-slate-500">{c.celular2}</p>}</td>
                          <td className={`${TD} whitespace-nowrap text-right font-mono`}>{fmtMoney(c.honorarios)}</td>
                          <td className={TD}>{fmtDate(c.fechaSolicitudDocumentos)}</td>
                          <td className={TD}>
                            <PillSelect label={`Documentos completos de ${fullName(c)}`} value={c.documentosCompletos} options={DOCUMENTOS_OPCIONES} style={DOCUMENTOS_STYLE} disabled={!editable || savingId !== null}
                              onChange={(next) => void quickSave(c.id, { kind: 'contratista', id: Number(c.id), data: { documentosCompletos: next } })} />
                          </td>
                          <td className={TD}>{fmtDate(c.fechaSolicitudJuridica)}</td>
                          <td className={TD}>{fmtDate(c.fechaRecepcionContrato)}</td>
                          <td className={`${TD} whitespace-nowrap`}>{c.numeroContrato || '—'}</td>
                          <td className={TD}>{fmtDate(c.fechaInicio)}</td>
                          <td className={TD}><Clamp text={c.observaciones} /></td>
                        </>
                      ) : cuenta ? (
                        <>
                          <td className={`${TD} whitespace-nowrap`}>No. {cuenta.numero}<p className="text-[11px] text-slate-500">{fmtPeriodo(cuenta.periodo)}</p></td>
                          <td className={TD}>
                            <PillSelect label={`Estado de la cuenta de ${fullName(c)}`} value={cuenta.estado} options={ESTADOS_CUENTA} style={ESTADO_STYLE} disabled={!editable || savingId !== null} onChange={(next) => handleEstado(c, cuenta, next)} />
                            <Faltantes cuenta={cuenta} onOpen={() => setDrawer({ id: c.id, tab: 'cuentas' })} />
                          </td>
                          <td className={TD}>{fmtDate(cuenta.fechaRecepcion)}</td>
                          <td className={TD}>{fmtDate(cuenta.fechaDevolucion)}</td>
                          <td className={TD}><Clamp text={cuenta.motivoDevolucion} /></td>
                          <td className={TD}>{fmtDate(cuenta.fechaRecepcionCorregida)}</td>
                          <td className={TD}>{fmtDate(cuenta.fechaAprobacion)}</td>
                          <td className={TD}>{fmtDate(cuenta.fechaEnvioPago)}</td>
                          <td className={TD}><Clamp text={cuenta.observaciones} /></td>
                        </>
                      ) : (
                        <td className={`${TD} text-slate-400`} colSpan={9}>
                          {SIN_CUENTA}{periodo ? ` en ${fmtPeriodo(periodo)}` : ''}
                          {editable && <button type="button" onClick={() => setDrawer({ id: c.id, cuenta: { id: null, form: { periodo: periodo || todayIso().slice(0, 7) } } })} className="ml-2 font-semibold text-teal-700 hover:underline">Agregar</button>}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {drawer && (drawer.id === null || drawerContratista) && (
        <ContratistaDrawer
          key={drawer.id ?? 'new'}
          contratista={drawerContratista}
          projectId={projectId}
          canEdit={editable}
          cargos={cargos}
          municipios={municipios}
          initialTab={drawer.tab}
          initialCuenta={drawer.cuenta}
          initialNotice={drawer.notice}
          onClose={() => setDrawer(null)}
          onCreated={(id) => setDrawer({ id, tab: 'cuentas', notice: 'Contratista creado. Ya puedes agregar sus cuentas de cobro.' })}
          onDelete={handleDelete}
          onChanged={load}
        />
      )}
      {(isImportOpen || (regresoGoogle && editable)) && (
        <ImportContratacionModal
          projects={projects.filter((p) => enabledProjectIds.includes(p.id))}
          currentProjectId={projectId}
          regresoGoogle={regresoGoogle}
          onClose={() => { setIsImportOpen(false); onRegresoUsado(); }}
          onImported={async (importedProjectId) => { if (importedProjectId === projectId) await load(); }}
        />
      )}
    </div>
  );
};

const PillSelect: React.FC<{
  label: string; value: string; options: readonly string[]; style: Record<string, string>; disabled: boolean; onChange: (value: string) => void;
}> = ({ label, value, options, style, disabled, onChange }) => (
  <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`cursor-pointer rounded-full border px-2 py-1 text-[11px] font-semibold outline-none disabled:cursor-default disabled:opacity-100 ${style[value] ?? ''}`}>
    {options.map((o) => <option key={o} value={o} className="bg-white text-slate-800">{o}</option>)}
  </select>
);

const Faltantes: React.FC<{ cuenta: CuentaCobro; onOpen: () => void }> = ({ cuenta, onOpen }) => {
  const total = camposFaltantes(cuenta).length;
  if (total === 0) return null;
  return <button type="button" onClick={onOpen} className="mt-1 block text-amber-700 hover:underline"><span className="text-[11px] font-semibold">{total === 1 ? 'Falta 1 dato' : `Faltan ${total} datos`}</span></button>;
};

const Clamp: React.FC<{ text: string }> = ({ text }) =>
  text ? <p className="line-clamp-2 min-w-48 max-w-72" title={text}>{text}</p> : <>—</>;
