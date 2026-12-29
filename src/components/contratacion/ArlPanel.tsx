import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, ChevronDown, ChevronRight, Download, FileText, Plus, ShieldCheck, Users, X } from 'lucide-react';
import {
  AFPS_ARL, AfiliacionArl, EMPRESA_ARL_VACIA, EmpresaArl, NIT_CON_SUBEMPRESA, SEXOS_ARL, TIPOS_DOCUMENTO_ARL, TIPOS_DOCUMENTO_CONTRATANTE,
  claveCargo, esObservacionArl, faltantesEmpresa, textoNovedadArl,
} from '../../../server/contratacion-arl';
import { CAMPOS_ARL, CampoArl, CatalogosArl, FilaArl, buscarMunicipio, cargarPlantilla, filaArl, generarPlantillaArl } from './plantillaArl';
import { Contratista, ObservacionPendiente, contratacionRequest, fmtDate, fmtMomento, fmtMoney, fullName, normalizeText, todayIso } from './contratacionShared';
import { INPUT } from './contratacionFields';
import type { ObservacionContrato } from './ObservacionesContratista';
import { SemaforoTramite } from './SemaforoTramite';
import { observacionesArl, pesoAtraso, tramiteArl, tramiteObservacion } from './semaforo';
import { RegistroRues, ResultadoRues, actividadesPorCiiu, buscarEnRues, nitSinDv } from './rues';

interface ArlPanelProps {
  contratistas: Contratista[];
  projectId: string;
  projectName: string;
  puedeVer: boolean; // permiso arl (ver)
  puedeLlenar: boolean; // permiso arl (editar)
  puedeDescargar: boolean; // permiso arl_afiliacion (editar)
  esAdmin: boolean; // empresas contratantes
  onChanged: () => Promise<void>;
}

interface DatosSeccion {
  empresas: EmpresaArl[];
  ocupaciones: { cargo: string; codigo: string }[];
  porConfirmar: { id: string; contratistaId: string; empresaNombre: string; descargadaEn: string }[];
}

type Plantilla = { buffer: ArrayBuffer; catalogos: CatalogosArl };
type ActividadArl = { nombre: string; riesgo: number };

const CARD = 'rounded-2xl border border-white bg-white shadow-lg shadow-blue-900/5';
const BOTON = 'inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px]! font-bold! text-white hover:bg-blue-700 disabled:opacity-50';
const BOTON_SUAVE = 'inline-flex items-center gap-1.5 rounded-lg border border-blue-100 bg-white px-2.5 py-1.5 text-[11px]! font-semibold! text-[#12295a] hover:border-blue-300 disabled:opacity-50';

const fmtFechaHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' }) : '—');
const errorDe = (err: unknown, otro: string) => (err instanceof Error ? err.message : otro);

// Sección ARL: quiénes no tienen afiliación, qué le falta a cada uno para la
// plantilla de Positiva (agrupado por campo, para llenarlo ahí mismo), las
// empresas a nombre de las cuales se afilia y, al final, la descarga de la
// plantilla con las personas completas. A quien le falte algo se le deja la
// novedad en su ficha (observación). Cada persona descargada queda
// "Descargada" hasta que se confirme que Positiva la aceptó. Si Positiva la
// devuelve, su motivo queda como observación por subsanar, arriba de todo;
// solo se cierra al registrar la subsanación, no al confirmar.
export const ArlPanel: React.FC<ArlPanelProps> = ({ contratistas, projectId, projectName, puedeVer, puedeLlenar, puedeDescargar, esAdmin, onChanged }) => {
  const [plantilla, setPlantilla] = useState<Plantilla | null>(null);
  const [datos, setDatos] = useState<DatosSeccion | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const [empresaId, setEmpresaId] = useState('');
  const [ficha, setFicha] = useState<string | null>(null);
  const [verEmpresas, setVerEmpresas] = useState(false);
  const [devolviendo, setDevolviendo] = useState<string | null>(null);

  const recargar = async () => setDatos(await contratacionRequest<DatosSeccion>('GET', { kind: 'contratacionArl', projectId }));

  useEffect(() => {
    if (!puedeVer) return;
    let vigente = true;
    Promise.all([cargarPlantilla(), contratacionRequest<DatosSeccion>('GET', { kind: 'contratacionArl', projectId })])
      .then(([p, d]) => { if (vigente) { setPlantilla(p); setDatos(d); } })
      .catch((err) => { if (vigente) setError(errorDe(err, 'No fue posible cargar la sección ARL.')); });
    return () => { vigente = false; };
  }, [projectId, puedeVer]);

  const activas = (datos?.empresas ?? []).filter((e) => e.activa);
  const empresa = activas.find((e) => e.id === empresaId) ?? activas[0] ?? null;
  const faltaEmpresa = empresa ? faltantesEmpresa(empresa) : ['una empresa contratante activa'];

  const pendientes = useMemo(() => contratistas.filter((c) => !c.checklist?.arl), [contratistas]);
  const ocupacionDe = (cargo: string) => datos?.ocupaciones.find((o) => o.cargo === claveCargo(cargo))?.codigo ?? '';
  const filas: FilaArl[] = useMemo(
    () => (plantilla && datos ? pendientes.map((c) => filaArl(c, ocupacionDe(c.cargo), plantilla.catalogos, empresa ?? EMPRESA_ARL_VACIA)) : []),
    [plantilla, datos, pendientes, empresa],
  );
  // Lo que falta de la empresa no es de la persona: no cuenta para sus grupos.
  const propios = (f: FilaArl) => f.faltantes.filter((x) => x.campo !== 'actividadEconomica' || Boolean(f.persona.actividadEconomica) || !faltaEmpresa.length);
  const listas = filas.filter((f) => propios(f).length === 0);
  const incompletas = filas.filter((f) => propios(f).length > 0);
  const hoy = todayIso();
  const porSubsanar = contratistas
    .flatMap((c) => observacionesArl(c).map((o) => ({ c, o, tramite: tramiteObservacion(o, hoy) })))
    .sort((a, b) => pesoAtraso(b.tramite) - pesoAtraso(a.tramite));
  const conSemaforo = filas.map((f) => ({ f, tramite: tramiteArl(contratistas.find((c) => c.id === f.persona.id)!, hoy) }))
    .sort((a, b) => pesoAtraso(b.tramite) - pesoAtraso(a.tramite));
  const porId = new Map<string, Contratista>(contratistas.map((c) => [c.id, c]));
  const descargadaDe = new Map<string, DatosSeccion['porConfirmar'][number]>((datos?.porConfirmar ?? []).map((a) => [a.contratistaId, a]));

  const grupos = CAMPOS_ARL
    .map(({ campo, label }) => ({ campo, label, filas: filas.filter((f) => propios(f).some((x) => x.campo === campo)) }))
    .filter((g) => g.filas.length > 0);

  if (!puedeVer) {
    return <p className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">No tienes acceso a la sección ARL. Un administrador puede darlo en Usuarios, permisos de Contratación.</p>;
  }
  if (error && (!plantilla || !datos)) return <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700" role="alert">{error}</p>;
  if (!plantilla || !datos) return <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" />;

  const toggle = (campo: string) => setAbiertos((prev) => {
    const next = new Set(prev);
    if (next.has(campo)) next.delete(campo); else next.add(campo);
    return next;
  });

  const guardarCampos = async (c: Contratista, cambios: Record<string, unknown>) => {
    setError('');
    setNotice('');
    await contratacionRequest('PATCH', {}, { kind: 'contratacionArlCampo', id: Number(c.id), data: cambios });
    await onChanged();
  };

  const guardarOcupacion = async (cargo: string, codigo: string) => {
    setError('');
    setNotice('');
    await contratacionRequest('PATCH', {}, { kind: 'contratacionArl', data: { projectId: Number(projectId), cargo, codigo } });
    await recargar();
  };

  const devolver = async (id: string, motivo: string) => {
    setNotice('');
    await contratacionRequest('PATCH', {}, { kind: 'arlAfiliacion', data: { afiliacionId: Number(id), estado: 'Devuelta', motivo } });
    await onChanged();
    setError('');
    setNotice('Devolución registrada: quedó en "Por subsanar" y en la ficha de la persona.');
  };

  const subsanar = async (observacionId: string, subsanacion: string) => {
    setNotice('');
    await contratacionRequest('PATCH', {}, { kind: 'contratacionNovedadArl', data: { observacionId: Number(observacionId), subsanacion } });
    await onChanged();
    setError('');
    setNotice('Subsanación registrada.');
  };

  const cambiarAfiliacion = async (id: string, contratistaId: string, estado: 'Confirmada' | 'Anulada') => {
    setError('');
    setNotice('');
    try {
      await contratacionRequest('PATCH', {}, { kind: 'arlAfiliacion', data: { afiliacionId: Number(id), estado } });
      await Promise.all([recargar(), onChanged()]);
      const persona = porId.get(contratistaId);
      const quedan = persona ? observacionesArl(persona).length : 0;
      const aviso = quedan ? ` Sigue con ${quedan} ${quedan === 1 ? 'observación' : 'observaciones'} por subsanar.` : '';
      setNotice((estado === 'Confirmada' ? 'Afiliación confirmada: la ARL quedó marcada en el checklist.' : 'Afiliación anulada.') + aviso);
    } catch (err) {
      setError(errorDe(err, 'No fue posible actualizar la afiliación.'));
    }
  };

  const descargar = async () => {
    if (!empresa || faltaEmpresa.length > 0) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await contratacionRequest<{ creadas: number; actualizadas: number; subsanadas: number }>('POST', {}, {
        kind: 'contratacionNovedadArl',
        data: {
          projectId: Number(projectId),
          novedades: incompletas.map((f) => ({ contratistaId: Number(f.persona.id), texto: textoNovedadArl(propios(f).map((x) => x.texto)) })),
          completos: listas.map((f) => Number(f.persona.id)),
        },
      });
      const partes = [r.creadas && `${r.creadas} nueva(s)`, r.actualizadas && `${r.actualizadas} actualizada(s)`, r.subsanadas && `${r.subsanadas} subsanada(s)`].filter(Boolean);
      const novedades = partes.length ? ` Novedades en las fichas: ${partes.join(', ')}.` : '';
      if (listas.length === 0) {
        await onChanged();
        setNotice(`Nadie tiene todos los datos todavía, así que no se descargó la plantilla.${novedades}`);
        return;
      }
      const archivo = await generarPlantillaArl(plantilla.buffer, listas);
      await contratacionRequest('POST', {}, {
        kind: 'arlAfiliacion',
        data: {
          projectId: Number(projectId),
          empresaId: Number(empresa.id),
          personas: listas.map((f) => ({ contratistaId: Number(f.persona.id), actividadEconomica: f.persona.actividadEconomica || empresa.actividadEconomica })),
        },
      });
      const url = URL.createObjectURL(new Blob([archivo], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `afiliacion_arl_${normalizeText(empresa.nombre).replace(/[^a-z0-9]+/g, '_')}_${normalizeText(projectName).replace(/[^a-z0-9]+/g, '_')}_${todayIso()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      await Promise.all([recargar(), onChanged()]);
      setNotice(`Plantilla descargada a nombre de ${empresa.nombre} con ${listas.length} persona(s).${incompletas.length ? ` ${incompletas.length} quedaron por fuera porque les falta información.` : ''}${novedades} Cuando Positiva acepte el cargue, confirma cada afiliación abajo.`);
    } catch (err) {
      setError(errorDe(err, 'No fue posible generar la plantilla.'));
    } finally {
      setBusy(false);
    }
  };

  const porIdPendiente = (id: string) => filas.some((f) => f.persona.id === id);

  const cargosDelGrupo = (grupo: FilaArl[]) => {
    const porCargo = new Map<string, { cargo: string; personas: number }>();
    grupo.forEach((f) => {
      const key = claveCargo(f.persona.cargo);
      porCargo.set(key, { cargo: f.persona.cargo, personas: (porCargo.get(key)?.personas ?? 0) + 1 });
    });
    return [...porCargo.values()];
  };

  const fichaContratista = ficha ? porId.get(ficha) ?? null : null;
  const fichaFila = ficha ? filas.find((f) => f.persona.id === ficha) ?? null : null;

  return (
    <div className="space-y-3.5">
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700" role="alert">{error}</p>}
      {notice && <p className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800" role="status"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {notice}</p>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <Resumen icon={Users} label="Sin afiliación a la ARL" value={pendientes.length} hint="Sin la ARL marcada en el checklist" />
        <Resumen icon={CheckCircle2} label="Listas para la plantilla" value={listas.length} hint="Tienen todos los datos" tone="text-emerald-700" />
        <Resumen icon={AlertTriangle} label="Con datos por completar" value={incompletas.length} hint={grupos.length ? `${grupos.length} campo(s) con pendientes` : 'Nada pendiente'} tone="text-amber-700" />
        <Resumen icon={FileText} label="Descargadas sin confirmar" value={datos.porConfirmar.length} hint="Esperan la respuesta de Positiva" tone="text-blue-700" />
      </div>

      {porSubsanar.length > 0 && (
        <section className={`${CARD} border-l-[3px] border-l-rose-500`} aria-label="ARL por subsanar">
          <div className="flex flex-wrap items-center gap-2 border-b border-blue-50 p-3.5">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            <h3 className="text-sm font-bold text-[#0b1a3a]">Por subsanar</h3>
            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700">{porSubsanar.length}</span>
            <span className="text-xs text-slate-500">Observaciones de la ARL sin corregir. Se cierran al registrar la subsanación.</span>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {porSubsanar.map(({ c, o, tramite }) => (
              <PorSubsanar key={o.id} contratista={c} observacion={o} semaforo={<SemaforoTramite tramite={tramite} />} editable={puedeLlenar} onFicha={porIdPendiente(c.id) ? () => setFicha(c.id) : null} onSave={(texto) => subsanar(o.id, texto)} />
            ))}
          </div>
        </section>
      )}

      <div className={`${CARD} p-3.5`}>
        <div className="flex flex-wrap items-center gap-2">
          <Building2 className="h-4 w-4 text-blue-600" />
          <span className="text-sm font-bold text-[#0b1a3a]">Empresa contratante</span>
          {activas.length > 0 ? (
            <select value={empresa?.id ?? ''} onChange={(e) => setEmpresaId(e.target.value)} className={`${INPUT} w-64`} aria-label="Empresa contratante">
              {activas.map((e) => <option key={e.id} value={e.id}>{e.nombre}{e.nit ? ` · NIT ${e.nit}` : ''}</option>)}
            </select>
          ) : <span className="text-xs text-amber-800">No hay empresas contratantes{esAdmin ? '' : '; un administrador debe crearla'}.</span>}
          {empresa && faltaEmpresa.length === 0 && (
            <span className="text-[11px] text-slate-500">
              Actividad {empresa.actividadEconomica} (riesgo {plantilla.catalogos.actividades.get(empresa.actividadEconomica)?.riesgo ?? '?'}) · Tipo {empresa.tipoContrato} · Naturaleza {empresa.naturaleza}
            </span>
          )}
          <button type="button" onClick={() => setVerEmpresas((v) => !v)} className={`${BOTON_SUAVE} ml-auto`}>{verEmpresas ? 'Cerrar' : esAdmin ? 'Administrar empresas' : 'Ver empresas'}</button>
        </div>
        {empresa && faltaEmpresa.length > 0 && <p className="mt-2 text-xs text-amber-800">A {empresa.nombre} le falta: {faltaEmpresa.join(', ')}. Sin esto no se puede descargar la plantilla{esAdmin ? '' : '; un administrador lo completa'}.</p>}
        {verEmpresas && <EmpresasEditor empresas={datos.empresas} catalogos={plantilla.catalogos} esAdmin={esAdmin} onSaved={(lista) => setDatos((prev) => (prev ? { ...prev, empresas: lista } : prev))} onError={setError} />}
      </div>

      <div className={CARD}>
        <div className="flex flex-wrap items-center gap-2 border-b border-blue-50 p-3.5">
          <ShieldCheck className="h-4 w-4 text-blue-600" />
          <h3 className="text-sm font-bold text-[#0b1a3a]">Lo que falta, por campo</h3>
          <span className="text-xs text-slate-500">Quien tenga varios campos vacíos aparece en cada grupo y queda lista cuando los completa.</span>
        </div>
        {grupos.length === 0 && (
          <p className="p-4 text-xs text-slate-600">{pendientes.length ? 'Todas las personas sin ARL tienen sus datos completos.' : 'No hay personas pendientes de afiliación.'}</p>
        )}
        {grupos.map((g) => (
          <div key={g.campo} className="border-b border-blue-50 last:border-b-0">
            <button type="button" onClick={() => toggle(g.campo)} className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left hover:bg-blue-50/40">
              {abiertos.has(g.campo) ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
              <span className="text-[13px] font-semibold text-[#12295a]">{g.label}</span>
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">{g.filas.length} {g.filas.length === 1 ? 'persona' : 'personas'}</span>
            </button>
            {abiertos.has(g.campo) && (
              <div className="space-y-1.5 px-3.5 pb-3">
                {g.campo === 'codigoOcupacion'
                  ? cargosDelGrupo(g.filas).map(({ cargo, personas }) => (
                    <OcupacionRow key={claveCargo(cargo)} cargo={cargo} personas={personas} codigo={ocupacionDe(cargo)} catalogos={plantilla.catalogos} editable={puedeLlenar} onSave={guardarOcupacion} onError={setError} />
                  ))
                  : g.filas.map((f) => {
                    const c = porId.get(f.persona.id)!;
                    const detalle = propios(f).filter((x) => x.campo === g.campo).map((x) => x.texto).join('; ');
                    return (
                      <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-50 px-2.5 py-2">
                        <button type="button" onClick={() => setFicha(c.id)} className="min-w-52 flex-1 text-left">
                          <p className="text-[12px] font-semibold text-[#1b2f57] hover:text-blue-700">{fullName(c)}</p>
                          <p className="text-[11px] text-slate-500">{c.tipoDocumento || 'CC'} {c.cedula || '—'} · Inicio {fmtDate(c.fechaInicio)} · EPS {c.eps || '—'} · Falta {detalle}</p>
                        </button>
                        <CampoEditor key={`${c.id}-${g.campo}`} campo={g.campo} contratista={c} catalogos={plantilla.catalogos} editable={puedeLlenar} onSave={(cambios) => guardarCampos(c, cambios)} onError={setError} />
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className={CARD}>
        <div className="flex items-center gap-2 border-b border-blue-50 p-3.5">
          <Users className="h-4 w-4 text-blue-600" />
          <h3 className="text-sm font-bold text-[#0b1a3a]">Personas sin ARL</h3>
          <span className="text-xs text-slate-500">Toca una persona para ver y llenar todos sus datos de ARL y su historial de afiliaciones.</span>
        </div>
        <div className="max-h-96 overflow-y-auto">
          {conSemaforo.map(({ f, tramite }) => {
            const c = porId.get(f.persona.id)!;
            const devuelta = observacionesArl(c).length > 0;
            const descargada = descargadaDe.get(c.id);
            const faltan = propios(f);
            return (
              <button key={c.id} type="button" onClick={() => setFicha(c.id)} className="flex w-full items-center gap-2 border-b border-blue-50 px-3.5 py-2 text-left last:border-b-0 hover:bg-blue-50/40">
                <span className="min-w-48 flex-1 text-[12px] font-semibold text-[#1b2f57]">{fullName(c)}</span>
                <SemaforoTramite tramite={tramite} />
                {devuelta && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">Por subsanar</span>}
                <span className="w-28 text-[11px] text-slate-500">Inicio {fmtDate(c.fechaInicio)}</span>
                <span className="w-32 truncate text-[11px] text-slate-500">{c.eps || 'Sin EPS'}</span>
                {descargada
                  ? <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">Descargada, por confirmar</span>
                  : faltan.length
                    ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Faltan {faltan.length}</span>
                    : <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">Lista</span>}
              </button>
            );
          })}
          {filas.length === 0 && <p className="p-4 text-xs text-slate-600">No hay personas pendientes de afiliación.</p>}
        </div>
      </div>

      {datos.porConfirmar.length > 0 && (
        <div className={CARD}>
          <div className="flex items-center gap-2 border-b border-blue-50 p-3.5">
            <FileText className="h-4 w-4 text-blue-600" />
            <h3 className="text-sm font-bold text-[#0b1a3a]">Descargadas, esperando a Positiva</h3>
            <span className="text-xs text-slate-500">Confirma cuando Positiva acepte el cargue: eso marca la ARL en el checklist.</span>
          </div>
          {datos.porConfirmar.map((a) => {
            const c = porId.get(a.contratistaId);
            return (
              <div key={a.id} className="flex flex-wrap items-center gap-2 border-b border-blue-50 px-3.5 py-2 last:border-b-0">
                <span className="min-w-48 flex-1 text-[12px] font-semibold text-[#1b2f57]">{c ? fullName(c) : 'Persona'}{c && observacionesArl(c).length > 0 && <span className="ml-2 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">Por subsanar</span>}</span>
                <span className="text-[11px] text-slate-500">{a.empresaNombre} · {fmtFechaHora(a.descargadaEn)}</span>
                {puedeDescargar && (
                  <>
                    <button type="button" onClick={() => void cambiarAfiliacion(a.id, a.contratistaId, 'Confirmada')} className={BOTON}>Confirmar</button>
                    <button type="button" aria-expanded={devolviendo === a.id} onClick={() => setDevolviendo(devolviendo === a.id ? null : a.id)} className={BOTON_SUAVE}>Devuelta con observaciones</button>
                    <button type="button" onClick={() => void cambiarAfiliacion(a.id, a.contratistaId, 'Anulada')} className={BOTON_SUAVE}>Anular</button>
                  </>
                )}
                {puedeDescargar && devolviendo === a.id && (
                  <TextoForm etiqueta="Observaciones de Positiva" ayuda="Escribe por qué Positiva devolvió la afiliación…" boton="Registrar devolución" maximo={1900}
                    onSave={async (texto) => { await devolver(a.id, texto); setDevolviendo(null); }} onCancel={() => setDevolviendo(null)} />
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className={`${CARD} flex flex-wrap items-center gap-3 p-3.5`}>
        <div className="min-w-60 flex-1">
          <p className="text-sm font-bold text-[#0b1a3a]">Plantilla de afiliación (Positiva, trabajador independiente)</p>
          <p className="text-xs text-slate-600">
            Se descarga tal cual, sin cambiar el formato, con las {listas.length} persona(s) que cumplen las reglas de cargue{empresa ? ` y a nombre de ${empresa.nombre}` : ''}.
            {incompletas.length > 0 && ` Las ${incompletas.length} con datos pendientes quedan por fuera y se les deja la novedad en su ficha.`}
          </p>
          {!puedeDescargar && <p className="mt-1 text-xs text-slate-500">No tienes permiso para descargar la plantilla.</p>}
        </div>
        {puedeDescargar && (
          <button type="button" onClick={() => void descargar()} disabled={busy || faltaEmpresa.length > 0 || pendientes.length === 0}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-[#0b6bff] px-4 py-2 text-[13px]! font-bold! text-white shadow-md shadow-blue-600/25 hover:from-blue-700 hover:to-blue-600 disabled:opacity-50">
            <Download className="h-4 w-4" /> {busy ? 'Generando…' : `Descargar plantilla (${listas.length})`}
          </button>
        )}
      </div>

      {fichaContratista && fichaFila && (
        <FichaArl
          contratista={fichaContratista}
          fila={fichaFila}
          faltantes={propios(fichaFila)}
          codigoOcupacion={ocupacionDe(fichaContratista.cargo)}
          empresa={empresa}
          catalogos={plantilla.catalogos}
          editable={puedeLlenar}
          onSave={async (cambios) => { await guardarCampos(fichaContratista, cambios); }}
          onClose={() => setFicha(null)}
        />
      )}
    </div>
  );
};

// Un texto corto con guardar y cancelar, dentro de una fila de la sección.
const TextoForm: React.FC<{ etiqueta: string; ayuda: string; boton: string; maximo: number; onSave: (texto: string) => Promise<void>; onCancel: () => void }> = ({ etiqueta, ayuda, boton, maximo, onSave, onCancel }) => {
  const [texto, setTexto] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const guardar = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!texto.trim()) { setError('Escribe el texto antes de guardar.'); return; }
    setSaving(true);
    setError('');
    try {
      await onSave(texto.trim());
    } catch (err) {
      setError(errorDe(err, 'No fue posible guardar.'));
      setSaving(false);
    }
  };
  return (
    <form onSubmit={guardar} className="w-full space-y-1.5">
      <textarea rows={2} autoFocus value={texto} maxLength={maximo} onChange={(e) => setTexto(e.target.value)} disabled={saving} aria-label={etiqueta} placeholder={ayuda} className={INPUT} />
      {error && <p className="text-[11px] text-rose-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={BOTON}>{saving ? 'Guardando…' : boton}</button>
        <button type="button" onClick={onCancel} disabled={saving} className={BOTON_SUAVE}>Cancelar</button>
      </div>
    </form>
  );
};

const PorSubsanar: React.FC<{
  contratista: Contratista; observacion: ObservacionPendiente; semaforo: React.ReactNode; editable: boolean;
  onFicha: (() => void) | null; onSave: (texto: string) => Promise<void>;
}> = ({ contratista, observacion: o, semaforo, editable, onFicha, onSave }) => {
  const [abierto, setAbierto] = useState(false);
  const notas = o.documentos.filter((doc) => doc.nota).map((doc) => `${doc.label}: ${doc.nota}`);
  return (
    <div className="flex flex-wrap items-start gap-2 border-b border-blue-50 px-3.5 py-2.5 last:border-b-0">
      <div className="min-w-60 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-[#1b2f57]">
          {onFicha ? <button type="button" onClick={onFicha} className="text-left font-semibold! text-[12px]! hover:text-blue-700 hover:underline">{fullName(contratista)}</button> : fullName(contratista)}
          {semaforo}
        </p>
        <p className="mt-0.5 whitespace-pre-wrap text-xs text-slate-700">{o.texto}</p>
        {notas.map((nota) => <p key={nota} className="text-[11px] text-slate-600">{nota}</p>)}
        <p className="text-[11px] text-slate-500">{fmtMomento(o.fecha)}{o.autor ? ` · ${o.autor}` : ''}</p>
      </div>
      {editable && !abierto && <button type="button" onClick={() => setAbierto(true)} className={BOTON_SUAVE}><CheckCircle2 className="h-3.5 w-3.5" /> Registrar subsanación</button>}
      {editable && abierto && <TextoForm etiqueta={`Subsanación de ${fullName(contratista)}`} ayuda="¿Qué se corrigió?" boton="Marcar como subsanada" maximo={2000} onSave={onSave} onCancel={() => setAbierto(false)} />}
    </div>
  );
};

const Resumen: React.FC<{ icon: typeof Users; label: string; value: number; hint: string; tone?: string }> = ({ icon: Icon, label, value, hint, tone = 'text-[#0b1a3a]' }) => (
  <div className={`${CARD} flex items-center gap-3 p-3.5`}>
    <Icon className="h-6 w-6 text-blue-600" />
    <div>
      <p className="text-[11px] font-semibold uppercase text-slate-500">{label}</p>
      <p className={`text-2xl font-extrabold ${tone}`}>{value}</p>
      <p className="text-[11px] text-slate-500">{hint}</p>
    </div>
  </div>
);

// ---------------------------------------------------------------- controles

// Departamento y municipio de la hoja DEPARTAMENTOS-MUNICIPIOS; se guarda
// como "MUNICIPIO, DEPARTAMENTO".
export const MunicipioSelect: React.FC<{ value: string; catalogos: CatalogosArl; disabled: boolean; onChange: (v: string) => void; label: string }> = ({ value, catalogos, disabled, onChange, label }) => {
  const actual = buscarMunicipio(value, catalogos.municipios).municipio;
  const [depto, setDepto] = useState(actual ? String(actual.codigoDepartamento) : '');
  const deptos = useMemo(() => [...new Map<number, string>(catalogos.municipios.map((m) => [m.codigoDepartamento, m.departamento])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es')), [catalogos]);
  const municipios = catalogos.municipios.filter((m) => String(m.codigoDepartamento) === depto).sort((a, b) => a.municipio.localeCompare(b.municipio, 'es'));
  return (
    <div className="flex gap-1.5">
      <select value={depto} disabled={disabled} onChange={(e) => { setDepto(e.target.value); onChange(''); }} className={`${INPUT} w-40`} aria-label={`${label}: departamento`}>
        <option value="">Departamento…</option>
        {deptos.map(([codigo, nombre]) => <option key={codigo} value={codigo}>{nombre}</option>)}
      </select>
      <select value={actual && String(actual.codigoDepartamento) === depto ? `${actual.municipio}, ${actual.departamento}` : value} disabled={disabled || !depto} onChange={(e) => onChange(e.target.value)} className={`${INPUT} w-44`} aria-label={`${label}: municipio`}>
        <option value="">Municipio…</option>
        {municipios.map((m) => <option key={m.codigoMunicipio} value={`${m.municipio}, ${m.departamento}`}>{m.municipio}</option>)}
      </select>
    </div>
  );
};

const EpsSelect: React.FC<{ value: string; catalogos: CatalogosArl; disabled: boolean; onChange: (v: string) => void }> = ({ value, catalogos, disabled, onChange }) => {
  const opciones = [...catalogos.codigosEps].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  const enLista = opciones.some(([, nombre]) => nombre === value);
  return (
    <select value={enLista ? value : ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`${INPUT} w-56`} aria-label="EPS">
      <option value="">{value && !enLista ? `${value} (elegir de la lista)` : 'Elegir EPS…'}</option>
      {opciones.map(([codigo, nombre]) => <option key={codigo} value={nombre}>{nombre} · {codigo}</option>)}
    </select>
  );
};

// El control de un campo; devuelve los cambios a guardar.
function control(campo: CampoArl, valor: string, setValor: (v: string) => void, catalogos: CatalogosArl, disabled: boolean, tipoDocumento: string, setTipoDocumento: (v: string) => void) {
  const props = { value: valor, disabled, className: `${INPUT} w-56` };
  switch (campo) {
    case 'fechaNacimiento': case 'fechaInicio': case 'fechaFin':
      return <input type="date" min="1940-01-01" max="2100-12-31" {...props} onChange={(e) => setValor(e.target.value)} aria-label={campo} />;
    case 'sexo': case 'afp': {
      const opciones = campo === 'sexo' ? SEXOS_ARL : AFPS_ARL;
      return (
        <select {...props} onChange={(e) => setValor(e.target.value)} aria-label={campo}>
          <option value="">Elegir…</option>
          {opciones.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    case 'municipioResidencia': case 'municipio':
      return <MunicipioSelect value={valor} catalogos={catalogos} disabled={disabled} onChange={setValor} label={campo === 'municipio' ? 'Municipio donde labora' : 'Municipio de residencia'} />;
    case 'eps':
      return <EpsSelect value={valor} catalogos={catalogos} disabled={disabled} onChange={setValor} />;
    case 'cedula':
      return (
        <div className="flex gap-1.5">
          <select value={tipoDocumento || 'CC'} disabled={disabled} onChange={(e) => setTipoDocumento(e.target.value)} className={`${INPUT} w-20`} aria-label="Tipo de documento">
            {TIPOS_DOCUMENTO_ARL.map((o) => <option key={o.value} value={o.value}>{o.value}</option>)}
          </select>
          <input {...props} className={`${INPUT} w-40`} onChange={(e) => setValor(e.target.value)} aria-label="Número de documento" />
        </div>
      );
    case 'actividadEconomica':
      return <input {...props} inputMode="numeric" maxLength={7} placeholder="7 dígitos (vacío = el de la empresa)" onChange={(e) => setValor(e.target.value.replace(/\D/g, ''))} aria-label="Actividad económica" />;
    default:
      return (
        <input {...props} type={campo === 'correo' ? 'email' : campo === 'honorarios' || campo === 'celular' ? 'tel' : 'text'}
          placeholder={campo === 'direccion' ? 'Calle 10 # 5-20, barrio' : ''} onChange={(e) => setValor(e.target.value)} aria-label={campo} />
      );
  }
}

const valorDe = (c: Contratista, campo: CampoArl) => String((c as unknown as Record<string, unknown>)[campo] ?? '');
const cambiosDe = (campo: CampoArl, valor: string, tipoDocumento: string): Record<string, unknown> => {
  if (campo === 'honorarios') return { honorarios: valor === '' ? null : Number(valor.replace(/\D/g, '')) };
  if (campo === 'cedula') return { cedula: valor, tipoDocumento: tipoDocumento === 'CC' ? '' : tipoDocumento };
  return { [campo]: valor };
};

// Una casilla, solo para el campo del grupo.
const CampoEditor: React.FC<{
  campo: CampoArl; contratista: Contratista; catalogos: CatalogosArl; editable: boolean;
  onSave: (cambios: Record<string, unknown>) => Promise<void>; onError: (msg: string) => void;
}> = ({ campo, contratista, catalogos, editable, onSave, onError }) => {
  const inicial = valorDe(contratista, campo);
  const [valor, setValor] = useState(inicial);
  const [tipoDocumento, setTipoDocumento] = useState(contratista.tipoDocumento || 'CC');
  const [saving, setSaving] = useState(false);
  const guardar = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try { await onSave(cambiosDe(campo, valor.trim(), tipoDocumento)); } catch (err) { onError(errorDe(err, 'No fue posible guardar.')); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={guardar} className="flex items-center gap-1.5">
      {control(campo, valor, setValor, catalogos, !editable || saving, tipoDocumento, setTipoDocumento)}
      {editable && <button type="submit" disabled={saving || (!valor.trim() && campo !== 'actividadEconomica') || (valor.trim() === inicial && tipoDocumento === (contratista.tipoDocumento || 'CC'))} className={BOTON}>{saving ? 'Guardando…' : 'Guardar'}</button>}
    </form>
  );
};

const OcupacionRow: React.FC<{
  cargo: string; personas: number; codigo: string; catalogos: CatalogosArl; editable: boolean;
  onSave: (cargo: string, codigo: string) => Promise<void>; onError: (msg: string) => void;
}> = ({ cargo, personas, codigo, catalogos, editable, onSave, onError }) => {
  const [valor, setValor] = useState(codigo);
  const [saving, setSaving] = useState(false);
  const nombre = catalogos.ocupaciones.get(valor.trim());
  const guardar = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try { await onSave(cargo, valor.trim()); } catch (err) { onError(errorDe(err, 'No fue posible guardar.')); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={guardar} className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-50 px-2.5 py-2">
      <div className="min-w-52 flex-1">
        <p className="text-[12px] font-semibold text-[#1b2f57]">{cargo || 'Sin cargo en la ficha'}</p>
        <p className="text-[11px] text-slate-500">{personas} {personas === 1 ? 'persona' : 'personas'} con este cargo · {valor.trim() ? (nombre ?? 'Ese código no está en la hoja CARGO-OCUPACIÓN de la plantilla') : 'Código de la hoja CARGO-OCUPACIÓN de la plantilla'}</p>
      </div>
      <input value={valor} inputMode="numeric" maxLength={4} placeholder="Ej.: 2635" disabled={!editable || saving || !cargo} onChange={(e) => setValor(e.target.value.replace(/\D/g, ''))} className={`${INPUT} w-28`} aria-label={`Código de ocupación de ${cargo}`} />
      {editable && cargo && <button type="submit" disabled={saving || !nombre || valor.trim() === codigo} className={BOTON}>{saving ? 'Guardando…' : 'Guardar'}</button>}
    </form>
  );
};

// ------------------------------------------------------------- ficha ARL

const GRUPOS_FICHA = ['Identificación', 'Contacto y residencia', 'Laboral y seguridad social'] as const;

const CAMPOS_FICHA: { campo: CampoArl; label: string; grupo: (typeof GRUPOS_FICHA)[number] }[] = [
  { campo: 'cedula', label: 'Documento', grupo: 'Identificación' },
  { campo: 'apellidos', label: 'Apellidos', grupo: 'Identificación' },
  { campo: 'nombres', label: 'Nombres', grupo: 'Identificación' },
  { campo: 'fechaNacimiento', label: 'Fecha de nacimiento', grupo: 'Identificación' },
  { campo: 'sexo', label: 'Sexo', grupo: 'Identificación' },
  { campo: 'correo', label: 'Correo electrónico', grupo: 'Contacto y residencia' },
  { campo: 'celular', label: 'Celular', grupo: 'Contacto y residencia' },
  { campo: 'direccion', label: 'Dirección de residencia', grupo: 'Contacto y residencia' },
  { campo: 'municipioResidencia', label: 'Municipio de residencia', grupo: 'Contacto y residencia' },
  { campo: 'eps', label: 'EPS', grupo: 'Laboral y seguridad social' },
  { campo: 'afp', label: 'Fondo de pensiones (AFP)', grupo: 'Laboral y seguridad social' },
  { campo: 'municipio', label: 'Municipio donde labora', grupo: 'Laboral y seguridad social' },
  { campo: 'fechaInicio', label: 'Inicio del contrato', grupo: 'Laboral y seguridad social' },
  { campo: 'fechaFin', label: 'Fin del contrato', grupo: 'Laboral y seguridad social' },
  { campo: 'honorarios', label: 'Honorarios mensuales', grupo: 'Laboral y seguridad social' },
  { campo: 'actividadEconomica', label: 'Actividad económica propia (riesgo)', grupo: 'Laboral y seguridad social' },
];

// Todos los datos de ARL de una persona en un formulario, con listas de la
// plantilla. Nada bloquea el guardado: lo que falte queda marcado y aparece
// en los grupos de la sección. Debajo, su historial de afiliaciones.
const FichaArl: React.FC<{
  contratista: Contratista; fila: FilaArl; faltantes: FilaArl['faltantes']; codigoOcupacion: string; empresa: EmpresaArl | null;
  catalogos: CatalogosArl; editable: boolean; onSave: (cambios: Record<string, unknown>) => Promise<void>; onClose: () => void;
}> = ({ contratista, fila, faltantes, codigoOcupacion, empresa, catalogos, editable, onSave, onClose }) => {
  const inicial = () => Object.fromEntries(CAMPOS_FICHA.map(({ campo }) => [campo, valorDe(contratista, campo)])) as Record<CampoArl, string>;
  const [form, setForm] = useState<Record<CampoArl, string>>(inicial);
  const [tipoDocumento, setTipoDocumento] = useState(contratista.tipoDocumento || 'CC');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [afiliaciones, setAfiliaciones] = useState<AfiliacionArl[] | null>(null);
  const [observaciones, setObservaciones] = useState<ObservacionContrato[] | null>(null);
  const [errorObservaciones, setErrorObservaciones] = useState('');

  useEffect(() => {
    contratacionRequest<AfiliacionArl[]>('GET', { kind: 'arlAfiliacion', contratistaId: contratista.id })
      .then(setAfiliaciones)
      .catch(() => setAfiliaciones([]));
  }, [contratista.id]);

  useEffect(() => {
    contratacionRequest<ObservacionContrato[]>('GET', { kind: 'contratistaObservacion', contratistaId: contratista.id })
      .then((lista) => setObservaciones(lista.filter(esObservacionArl)))
      .catch((err) => setErrorObservaciones(errorDe(err, 'No fue posible cargar las observaciones.')));
  }, [contratista.id]);

  const original = inicial();
  const guardar = async (event: React.FormEvent) => {
    event.preventDefault();
    const cambios = CAMPOS_FICHA.reduce<Record<string, unknown>>((acc, { campo }) => {
      if (form[campo].trim() !== original[campo]) Object.assign(acc, cambiosDe(campo, form[campo].trim(), tipoDocumento));
      return acc;
    }, {});
    if (tipoDocumento !== (contratista.tipoDocumento || 'CC')) cambios.tipoDocumento = tipoDocumento === 'CC' ? '' : tipoDocumento;
    if (!Object.keys(cambios).length) { setNotice('No hay cambios.'); return; }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await onSave(cambios);
      setNotice('Datos de ARL guardados.');
    } catch (err) {
      setError(errorDe(err, 'No fue posible guardar.'));
    } finally {
      setSaving(false);
    }
  };

  const faltaEn = (campo: CampoArl) => faltantes.filter((f) => f.campo === campo).map((f) => f.texto).join('; ');
  const actividad = contratista.actividadEconomica || empresa?.actividadEconomica || '';
  const infoActividad = catalogos.actividades.get(actividad);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label={`Datos de ARL de ${fullName(contratista)}`}>
      <button type="button" className="flex-1 cursor-default" onClick={onClose} aria-label="Cerrar" tabIndex={-1} />
      <div className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900">Datos de ARL · {fullName(contratista)}</h3>
            <p className="text-[11px] text-slate-500">{faltantes.length ? `Faltan ${faltantes.length} dato(s) para la plantilla.` : 'Lista para la plantilla.'} {contratista.cargo || 'Sin cargo'} · código de ocupación {codigoOcupacion || 'sin definir (se pone por cargo)'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {notice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800" role="status">{notice}</p>}
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700" role="alert">{error}</p>}
          <form id="ficha-arl" onSubmit={guardar} className="space-y-3">
            {GRUPOS_FICHA.map((grupo) => (
              <div key={grupo} className="rounded-lg border border-slate-200 bg-slate-100/80 p-3">
                <h5 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-blue-900">{grupo}</h5>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {CAMPOS_FICHA.filter((c) => c.grupo === grupo).map(({ campo, label }) => (
                    <div key={campo} className={`space-y-1 ${['municipioResidencia', 'municipio', 'cedula', 'direccion'].includes(campo) ? 'sm:col-span-2' : ''}`}>
                      <span className="text-[11px] font-semibold text-slate-600">{label}</span>
                      {control(campo, form[campo], (v) => setForm((prev) => ({ ...prev, [campo]: v })), catalogos, !editable || saving, tipoDocumento, setTipoDocumento)}
                      {campo === 'actividadEconomica' && (
                        <p className="text-[11px] text-slate-500">{infoActividad ? `Se usa ${actividad}, riesgo ${infoActividad.riesgo}${contratista.actividadEconomica ? '' : ' (el de la empresa)'}.` : 'Sin actividad válida.'}</p>
                      )}
                      {faltaEn(campo) && <p className="text-[11px] font-semibold text-amber-700">Falta: {faltaEn(campo)}</p>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </form>

          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-800">Observaciones de la ARL</h4>
            {errorObservaciones && <p className="text-[11px] text-rose-700" role="alert">{errorObservaciones}</p>}
            {observaciones === null && !errorObservaciones && <p className="text-[11px] text-slate-500">Cargando…</p>}
            {observaciones?.length === 0 && <p className="text-[11px] text-slate-500">No tiene observaciones de la ARL.</p>}
            {observaciones?.map((o) => (
              <div key={o.id} className={`rounded-lg border p-2.5 text-[11px] text-slate-600 ${o.subsanadaEn ? 'border-slate-100' : 'border-rose-200 bg-rose-50/50'}`}>
                <p className="flex flex-wrap items-center gap-2 font-semibold text-slate-800">{o.subsanadaEn ? 'Subsanada' : 'Por subsanar'}{!o.subsanadaEn && <SemaforoTramite tramite={tramiteObservacion(o, todayIso())} />}</p>
                <p className="whitespace-pre-wrap text-xs text-slate-700">{o.texto}</p>
                {o.documentos.filter((doc) => doc.nota || doc.subsanacion).map((doc) => <p key={doc.key}>{doc.label}{doc.nota ? `: ${doc.nota}` : ''}{doc.subsanacion ? ` — ${doc.subsanacion}` : ''}</p>)}
                <p className="text-slate-500">{fmtMomento(o.fecha)}{o.autor ? ` · ${o.autor}` : ''}</p>
                {o.subsanadaEn && <p className="text-emerald-800">{o.subsanacionTexto || 'Subsanada por documento'} · {fmtMomento(o.subsanadaEn)}{o.subsanacionAutor ? ` · ${o.subsanacionAutor}` : ''}</p>}
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-800">Afiliaciones a la ARL</h4>
            {afiliaciones === null && <p className="text-[11px] text-slate-500">Cargando…</p>}
            {afiliaciones?.length === 0 && <p className="text-[11px] text-slate-500">Todavía no ha salido en ninguna plantilla descargada.</p>}
            {afiliaciones?.map((a) => (
              <div key={a.id} className="rounded-lg border border-slate-100 p-2.5 text-[11px] text-slate-600">
                <p className="font-semibold text-slate-800">{a.empresaNombre} · NIT {a.nit} · {a.estado}</p>
                <p>Descargada {fmtFechaHora(a.descargadaEn)}{a.descargadaPor ? ` por ${a.descargadaPor}` : ''}{a.actividadEconomica ? ` · actividad ${a.actividadEconomica}` : ''}</p>
                {a.confirmadaEn && <p>Confirmada {fmtFechaHora(a.confirmadaEn)}{a.confirmadaPor ? ` por ${a.confirmadaPor}` : ''}</p>}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-400">Valor del contrato calculado: {fmtMoney(typeof fila.valores[21] === 'number' ? fila.valores[21] : null)}</p>
        </div>
        {editable && (
          <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
            <button type="button" onClick={onClose} className={BOTON_SUAVE}>Cerrar</button>
            <button type="submit" form="ficha-arl" disabled={saving} className={BOTON}>{saving ? 'Guardando…' : 'Guardar datos de ARL'}</button>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- empresas

const EmpresasEditor: React.FC<{
  empresas: EmpresaArl[]; catalogos: CatalogosArl; esAdmin: boolean;
  onSaved: (lista: EmpresaArl[]) => void; onError: (msg: string) => void;
}> = ({ empresas, catalogos, esAdmin, onSaved, onError }) => {
  const [editando, setEditando] = useState<EmpresaArl | null>(null);
  return (
    <div className="mt-3 space-y-2">
      <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
        La plantilla se contradice en dos códigos: el encabezado dice tipo 1 administrativo, 2 comercial, 3 civil y naturaleza 1 público, 2 privado; su hoja de reglas dice 2 civil, 3 comercial y 1 privado, 2 público. Confirma con Positiva qué código usar.
      </p>
      {empresas.map((e) => (
        <div key={e.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-50 px-2.5 py-2 text-[11px] text-slate-600">
          <span className="min-w-40 flex-1"><b className="text-[12px] text-[#1b2f57]">{e.nombre}</b>{e.activa ? '' : ' (inactiva)'}</span>
          <span>{e.tipoDocumento} {e.nit || 'sin NIT'}</span>
          <span>Actividad {e.actividadEconomica || '—'} (riesgo {catalogos.actividades.get(e.actividadEconomica)?.riesgo ?? '—'})</span>
          <span>Centro de trabajo {e.actividadCentroTrabajo || '—'}</span>
          <span>Tipo {e.tipoContrato ?? '—'} · Naturaleza {e.naturaleza ?? '—'}</span>
          {esAdmin && <button type="button" onClick={() => setEditando(e)} className={BOTON_SUAVE}>Editar</button>}
        </div>
      ))}
      {empresas.length === 0 && <p className="text-[11px] text-slate-500">Aún no hay empresas contratantes.</p>}
      {esAdmin && !editando && <button type="button" onClick={() => setEditando({ ...EMPRESA_ARL_VACIA })} className={BOTON_SUAVE}><Plus className="h-3.5 w-3.5" /> Nueva empresa</button>}
      {!esAdmin && <p className="text-[11px] text-slate-500">Solo un administrador puede crear o editar empresas.</p>}
      {esAdmin && editando && <EmpresaForm empresa={editando} catalogos={catalogos} onCancel={() => setEditando(null)} onSaved={(lista) => { onSaved(lista); setEditando(null); }} onError={onError} />}
    </div>
  );
};

const EmpresaForm: React.FC<{ empresa: EmpresaArl; catalogos: CatalogosArl; onCancel: () => void; onSaved: (lista: EmpresaArl[]) => void; onError: (msg: string) => void }> = ({ empresa, catalogos, onCancel, onSaved, onError }) => {
  const [form, setForm] = useState(empresa);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof EmpresaArl>(key: K, value: EmpresaArl[K]) => setForm((prev) => ({ ...prev, [key]: value }));
  const [buscando, setBuscando] = useState(false);
  const [rues, setRues] = useState<ResultadoRues | null>(null);
  const [rueselegido, setRuesElegido] = useState(0);
  const consultarRues = async () => {
    setBuscando(true);
    setRues(null);
    try {
      const resultado = await buscarEnRues(form.nit);
      setRues(resultado);
      setRuesElegido(0);
    } catch (err) {
      onError(errorDe(err, 'No fue posible consultar el RUES.'));
    } finally {
      setBuscando(false);
    }
  };
  // Solo copia lo que la persona confirma; el nombre en la app y los códigos
  // de actividad se dejan como sugerencia porque Positiva no los saca del RUES.
  const usarRues = (r: RegistroRues, actividad: string) => {
    setForm((prev) => ({ ...prev, nit: nitSinDv(r.nit), tipoDocumento: 'NI', nombre: prev.nombre.trim() ? prev.nombre : r.razonSocial, ...(actividad ? { actividadEconomica: actividad, actividadCentroTrabajo: prev.actividadCentroTrabajo || actividad } : {}) }));
    setRues(null);
  };
  const guardar = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const lista = await contratacionRequest<EmpresaArl[]>(form.id ? 'PATCH' : 'POST', {}, { kind: 'arlEmpresa', ...(form.id ? { id: Number(form.id) } : {}), data: form });
      onSaved(lista);
    } catch (err) {
      onError(errorDe(err, 'No fue posible guardar la empresa.'));
    } finally {
      setSaving(false);
    }
  };
  const campo = (texto: string, children: React.ReactNode, ayuda?: string) => (
    <label className="block space-y-1"><span className="text-[11px] font-semibold text-slate-600">{texto}</span>{children}{ayuda && <span className="block text-[10px] text-slate-500">{ayuda}</span>}</label>
  );
  const actividad = (codigo: string) => (catalogos.actividades.get(codigo) ? `Riesgo ${catalogos.actividades.get(codigo)!.riesgo}: ${catalogos.actividades.get(codigo)!.nombre.slice(0, 90)}` : codigo ? 'No está en la hoja ACTIVIDADES ECONOMICAS' : '');
  return (
    <form onSubmit={guardar} className="space-y-3 rounded-xl border border-blue-100 p-3">
      <fieldset disabled={saving} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {campo('Nombre (solo para la app)', <input value={form.nombre} onChange={(e) => set('nombre', e.target.value)} className={INPUT} required />)}
        {campo('Tipo de documento', (
          <select value={form.tipoDocumento} onChange={(e) => set('tipoDocumento', e.target.value)} className={INPUT}>
            {TIPOS_DOCUMENTO_CONTRATANTE.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        ))}
        {campo('NIT (9 dígitos, sin DV)', (
          <div className="flex gap-1">
            <input value={form.nit} inputMode="numeric" maxLength={12} onChange={(e) => set('nit', nitSinDv(e.target.value))} className={INPUT} />
            <button type="button" onClick={consultarRues} disabled={buscando} className={BOTON_SUAVE} title="Buscar el NIT en los datos abiertos del RUES (Confecámaras)">{buscando ? 'Buscando…' : 'Buscar en RUES'}</button>
          </div>
        ))}
        {form.nit === NIT_CON_SUBEMPRESA && campo('Sub empresa (código)', <input value={form.subEmpresa} inputMode="numeric" onChange={(e) => set('subEmpresa', e.target.value.replace(/\D/g, ''))} className={INPUT} />)}
        {campo('Actividad a ejecutar por defecto (7 dígitos)', <input value={form.actividadEconomica} inputMode="numeric" maxLength={7} onChange={(e) => set('actividadEconomica', e.target.value.replace(/\D/g, ''))} className={INPUT} />, actividad(form.actividadEconomica))}
        {campo('Actividad del centro de trabajo (7 dígitos)', <input value={form.actividadCentroTrabajo} inputMode="numeric" maxLength={7} onChange={(e) => set('actividadCentroTrabajo', e.target.value.replace(/\D/g, ''))} className={INPUT} />, actividad(form.actividadCentroTrabajo))}
        {campo('Tipo de contrato (código)', (
          <select value={form.tipoContrato ?? ''} onChange={(e) => set('tipoContrato', e.target.value ? Number(e.target.value) : null)} className={INPUT}>
            <option value="">Elegir…</option>{[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        ))}
        {campo('Naturaleza del contrato (código)', (
          <select value={form.naturaleza ?? ''} onChange={(e) => set('naturaleza', e.target.value ? Number(e.target.value) : null)} className={INPUT}>
            <option value="">Elegir…</option>{[1, 2].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        ))}
        {campo('Suministra transporte', (
          <select value={form.suministraTransporte} onChange={(e) => set('suministraTransporte', e.target.value === 'S' ? 'S' : 'N')} className={INPUT}>
            <option value="N">N · No</option><option value="S">S · Sí</option>
          </select>
        ))}
        {campo('¿Afiliación de taxista?', (
          <select value={form.taxista} onChange={(e) => set('taxista', e.target.value === 'SI' ? 'SI' : 'NO')} className={INPUT}>
            <option value="NO">NO</option><option value="SI">SI</option>
          </select>
        ))}
        {campo('Estado', (
          <select value={form.activa ? 'si' : 'no'} onChange={(e) => set('activa', e.target.value === 'si')} className={INPUT}>
            <option value="si">Activa</option><option value="no">Inactiva</option>
          </select>
        ))}
      </fieldset>
      {rues && <RuesResultado resultado={rues} elegido={rueselegido} onElegir={setRuesElegido} catalogos={catalogos} onUsar={usarRues} onCerrar={() => setRues(null)} />}
      <p className="text-[11px] text-slate-500">La fecha de inicio de cobertura es la de inicio del contrato o, si ya empezó, la de la descarga.</p>
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={BOTON}>{saving ? 'Guardando…' : 'Guardar empresa'}</button>
        <button type="button" onClick={onCancel} className={BOTON_SUAVE}>Cancelar</button>
      </div>
    </form>
  );
};

const RuesResultado: React.FC<{
  resultado: ResultadoRues;
  elegido: number;
  onElegir: (i: number) => void;
  catalogos: CatalogosArl;
  onUsar: (r: RegistroRues, actividad: string) => void;
  onCerrar: () => void;
}> = ({ resultado, elegido, onElegir, catalogos, onUsar, onCerrar }) => {
  const [actividad, setActividad] = useState('');
  const r = resultado.registros[elegido];
  const sugeridas = r ? [...actividadesPorCiiu<ActividadArl>(r.ciiuPrincipal, catalogos.actividades), ...actividadesPorCiiu<ActividadArl>(r.ciiuSecundario, catalogos.actividades)] : [];
  const fuente = `Datos abiertos del RUES (Confecámaras en datos.gov.co)${resultado.actualizado ? `, actualizados el ${fmtDate(resultado.actualizado)}` : ''}.`;
  if (!r) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        No hay registros con ese NIT. {fuente} Revisa el número o confirma los datos con el certificado de existencia.
        <button type="button" onClick={onCerrar} className="ml-2 underline">Cerrar</button>
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-slate-700">
      {resultado.registros.length > 1 && (
        <label className="block space-y-1"><span className="font-semibold">Hay {resultado.registros.length} registros con ese NIT</span>
          <select value={elegido} onChange={(e) => { onElegir(Number(e.target.value)); setActividad(''); }} className={INPUT}>
            {resultado.registros.map((x, i) => <option key={i} value={i}>{x.razonSocial} · {x.estadoMatricula} · {x.camara}</option>)}
          </select>
        </label>
      )}
      <p className="text-sm font-semibold text-slate-800">{r.razonSocial}</p>
      <p>NIT {r.nit}-{r.digitoVerificacion} · {r.organizacionJuridica || r.categoria} · Cámara de {r.camara}, matrícula {r.matricula}</p>
      <p>
        Matrícula <span className={r.estadoMatricula === 'ACTIVA' ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>{r.estadoMatricula || 'sin estado'}</span>
        {r.ultimoAnoRenovado && <> · renovada hasta {r.ultimoAnoRenovado}</>} · CIIU {r.ciiuPrincipal}{r.ciiuSecundario ? ` y ${r.ciiuSecundario}` : ''}
      </p>
      {r.estadoMatricula !== 'ACTIVA' && <p className="font-semibold text-red-700">La matrícula no está activa: confirma con la empresa antes de afiliar a su nombre.</p>}
      {sugeridas.length > 0 && (
        <label className="block space-y-1"><span className="font-semibold">Actividad de Positiva que corresponde al CIIU (opcional)</span>
          <select value={actividad} onChange={(e) => setActividad(e.target.value)} className={INPUT}>
            <option value="">No cambiar las actividades</option>
            {sugeridas.map(([codigo, a]) => <option key={codigo} value={codigo}>{codigo} · riesgo {a.riesgo} · {a.nombre.slice(0, 80)}</option>)}
          </select>
        </label>
      )}
      <p className="text-[11px] text-slate-500">{fuente} Verifica antes de guardar: estos datos pueden tener días de atraso.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => onUsar(r, actividad)} className={BOTON}>Usar estos datos</button>
        <button type="button" onClick={onCerrar} className={BOTON_SUAVE}>Descartar</button>
      </div>
    </div>
  );
};
