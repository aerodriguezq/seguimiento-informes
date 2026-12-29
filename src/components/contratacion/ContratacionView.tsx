import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, CalendarClock, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleDollarSign, Download, Eye, FileCheck, Handshake,
  Info, Loader2, Pencil, Plus, ScanText, Scale, Search, ShieldCheck, SlidersHorizontal, Trash2, Upload, User, Users, X, type LucideIcon,
} from 'lucide-react';
import { Project } from '../../types';
import { useAuth } from '../../auth/AuthContext';
import {
  CHECKLIST_CONTRATISTA, Contratista, CuentaCobro, RegresoGoogle, DOCUMENTOS_OPCIONES, DOCUMENTOS_STYLE, ESTADOS_CUENTA, ESTADO_STYLE,
  ESTADOS_DE_DEVOLUCION, cambioDeEstado, camposFaltantes, contratacionRequest, cuentaVisible, fmtDate, fmtMoney, fmtPeriodo, fullName, normalizeText, todayIso,
} from './contratacionShared';
import { exportarExcel } from './contratacionExcel';
import { ContratistaDrawer, CuentaDraft, FichaTab } from './ContratistaDrawer';
import { avanceChecklist, cuentasPrevistas } from './ChecklistContratista';
import { ImportContratacionModal } from './ImportContratacionModal';
import { ArlPanel } from './ArlPanel';
import { ListaDesplegable, Opcion, aOpciones } from '../common/ListaDesplegable';
import { SemaforoTramite } from './SemaforoTramite';
import {
  Tramite, masAtrasado, observacionesArl, otrasObservaciones, pesoAtraso, tramiteArl, tramiteCuenta, tramiteDocumentos, tramiteJuridica, tramiteSubsanacion,
} from './semaforo';
import { Dropdown, MENU_ITEM, Pendiente, PendientesBell, Seccion } from './ContratacionShell';

interface ContratacionViewProps {
  currentProject: Project | null;
  projects: Project[];
  enabledProjectIds: string[] | null; // null = aún cargando
  regresoGoogle: RegresoGoogle | null;
  onRegresoUsado: () => void;
  onLoaded: (ok: boolean) => void;
  seccion: Seccion;
  onSeccion: (seccion: Seccion) => void;
  topBar: React.ReactNode; // selector de proyecto y menú del usuario
}

const SIN_CUENTA = 'Sin cuenta';
const POR_PAGINA = 25;
const TH = 'whitespace-nowrap border-y border-blue-100 px-2 py-2.5 text-left text-[10px] font-bold uppercase text-[#1e3a6e]';
const TD = 'border-b border-blue-50 px-2 py-1.5 align-middle text-[12px] text-[#1b2f57]';

// Lo que la campana avisa; elegir uno filtra la tabla a esas personas. Se
// evalúa sobre la última cuenta de cada persona. `tramite` es el que mide el
// semáforo; los que no lo tienen solo se cuentan.
const PENDIENTES: { key: string; label: string; seccion: Seccion; test: (c: Contratista) => boolean; tramite?: (c: Contratista, hoy: string) => Tramite | null }[] = [
  { key: 'devueltas', label: 'Cuentas devueltas por corregir', seccion: 'cuentas', test: (c) => c.cuentas[0]?.estado === 'Devuelta con observaciones', tramite: (c, hoy) => tramiteCuenta(c.cuentas[0], hoy) },
  { key: 'incompletas', label: 'Cuentas con datos por completar', seccion: 'cuentas', test: (c) => Boolean(c.cuentas[0] && camposFaltantes(c.cuentas[0]).length > 0) },
  { key: 'sinCuenta', label: 'Personas sin cuenta de cobro', seccion: 'cuentas', test: (c) => c.cuentas.length === 0 },
  { key: 'documentos', label: 'Documentos incompletos', seccion: 'personal', test: (c) => c.documentosCompletos !== 'Sí', tramite: tramiteDocumentos },
  { key: 'subsanar', label: 'Observaciones por subsanar', seccion: 'personal', test: (c) => otrasObservaciones(c).length > 0, tramite: (c, hoy) => tramiteSubsanacion(otrasObservaciones(c), hoy) },
  { key: 'contrato', label: 'En jurídica, sin contrato recibido', seccion: 'personal', test: (c) => Boolean(c.fechaSolicitudJuridica && !c.fechaRecepcionContrato), tramite: tramiteJuridica },
  { key: 'cedula', label: 'Personas sin cédula', seccion: 'personal', test: (c) => !c.cedula },
  { key: 'arlSubsanar', label: 'ARL por subsanar', seccion: 'arl', test: (c) => observacionesArl(c).length > 0, tramite: (c, hoy) => tramiteSubsanacion(observacionesArl(c), hoy) },
  { key: 'arl', label: 'Sin afiliación a la ARL', seccion: 'personal', test: (c) => !c.checklist?.arl, tramite: tramiteArl },
  { key: 'checklist', label: 'Checklist incompleto', seccion: 'personal', test: (c) => avanceChecklist(c) < CHECKLIST_CONTRATISTA.length },
];

// Columnas que se pueden ocultar desde el botón "Columnas" (Contratista y
// Acciones quedan fijas, siempre visibles) y, de las que lo admiten, con qué
// tipo de filtro aparecen en la fila de filtros bajo el encabezado.
type TipoFiltroColumna = 'texto' | 'fecha' | 'numero' | 'checklist' | 'cuentasPrevistas' | 'devoluciones';
const COLUMNAS_PERSONAL: { key: string; label: string; filtro?: TipoFiltroColumna }[] = [
  { key: 'cargoMunicipio', label: 'Cargo / municipio' },
  { key: 'celular', label: 'Celular', filtro: 'texto' },
  { key: 'honorarios', label: 'Honorarios', filtro: 'numero' },
  { key: 'fechaSolicitudDocumentos', label: 'Solicitud docs.', filtro: 'fecha' },
  { key: 'documentosCompletos', label: 'Docs. completos' },
  { key: 'fechaSolicitudJuridica', label: 'Solicitud jurídica', filtro: 'fecha' },
  { key: 'fechaRecepcionContrato', label: 'Recepción contrato', filtro: 'fecha' },
  { key: 'numeroContrato', label: 'No. contrato', filtro: 'texto' },
  { key: 'fechaInicio', label: 'Inicio', filtro: 'fecha' },
  { key: 'checklist', label: 'Checklist', filtro: 'checklist' },
  { key: 'cuentas', label: 'Cuentas', filtro: 'cuentasPrevistas' },
  { key: 'observaciones', label: 'Observaciones', filtro: 'texto' },
];
const COLUMNAS_CUENTAS: { key: string; label: string; filtro?: TipoFiltroColumna }[] = [
  { key: 'cargoMunicipio', label: 'Cargo / municipio' },
  { key: 'cuenta', label: 'Cuenta' },
  { key: 'estado', label: 'Estado' },
  { key: 'fechaRecepcion', label: 'Recepción', filtro: 'fecha' },
  { key: 'fechaDevolucion', label: 'Devolución', filtro: 'fecha' },
  { key: 'motivoDevolucion', label: 'Motivo devolución', filtro: 'texto' },
  { key: 'fechaRecepcionCorregida', label: 'Corregida', filtro: 'fecha' },
  { key: 'fechaAprobacionEjecucion', label: 'Aprob. ejecución', filtro: 'fecha' },
  { key: 'fechaAprobacionJuridica', label: 'Aprob. jurídica', filtro: 'fecha' },
  { key: 'fechaEnvioPago', label: 'Envío a pago', filtro: 'fecha' },
  { key: 'devoluciones', label: 'Devoluciones', filtro: 'devoluciones' },
];

type FiltroFecha = { desde: string; hasta: string };
type FiltroNumero = { min: string; max: string };
const fechaActiva = (r?: FiltroFecha) => Boolean(r && (r.desde || r.hasta));
const numeroActivo = (r?: FiltroNumero) => Boolean(r && (r.min !== '' || r.max !== ''));
const coincideTexto = (valor: string | null | undefined, query: string) => !query || normalizeText(valor ?? '').includes(normalizeText(query));
const coincideFecha = (valor: string | null, r?: FiltroFecha) => {
  if (!fechaActiva(r)) return true;
  if (!valor) return false;
  if (r!.desde && valor < r!.desde) return false;
  if (r!.hasta && valor > r!.hasta) return false;
  return true;
};
const coincideNumero = (valor: number | null, r?: FiltroNumero) => {
  if (!numeroActivo(r)) return true;
  if (valor === null) return false;
  if (r!.min !== '' && valor < Number(r!.min)) return false;
  if (r!.max !== '' && valor > Number(r!.max)) return false;
  return true;
};

export const ContratacionView: React.FC<ContratacionViewProps> = ({ currentProject, projects, enabledProjectIds, regresoGoogle, onRegresoUsado, onLoaded, topBar, seccion, onSeccion }) => {
  const { canEdit, canView, user } = useAuth();
  const editable = canEdit('contratacion');
  const canDelete = editable && user.isAdmin;
  const enCuentas = seccion === 'cuentas';
  const enArl = seccion === 'arl';
  const projectId = currentProject?.id ?? '';
  const isEnabled = Boolean(enabledProjectIds?.includes(projectId));

  const [contratistas, setContratistas] = useState<Contratista[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [cargo, setCargo] = useState('');
  const [municipio, setMunicipio] = useState('');
  const [documentos, setDocumentos] = useState('');
  const [estado, setEstado] = useState('');
  const [periodo, setPeriodo] = useState(''); // '' = la más reciente de cada persona
  const [pendiente, setPendiente] = useState('');
  const [orden, setOrden] = useState<'atraso' | 'lista'>('atraso');
  const [page, setPage] = useState(1);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ id: string | null; cuenta?: CuentaDraft; notice?: string; tab?: FichaTab } | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [releyendoCarpetas, setReleyendoCarpetas] = useState<{ pasada: number; total: number } | null>(null);
  const [colFiltros, setColFiltros] = useState<Record<string, string | FiltroFecha | FiltroNumero>>({});
  const [colsOcultas, setColsOcultas] = useState<Set<string>>(new Set());

  // Qué columnas se ocultaron queda guardado por usuario y por sección
  // (Personal / Cuentas de cobro tienen columnas distintas).
  const colsKey = `contratacion:colsOcultas:${seccion}:${user.email}`;
  useEffect(() => {
    try {
      const raw = localStorage.getItem(colsKey);
      setColsOcultas(new Set(raw ? (JSON.parse(raw) as string[]) : []));
    } catch {
      setColsOcultas(new Set());
    }
  }, [colsKey]);
  const toggleCol = (key: string) => {
    setColsOcultas((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      try { localStorage.setItem(colsKey, JSON.stringify([...next])); } catch { /* localStorage no disponible */ }
      return next;
    });
  };
  const colVisible = (key: string) => !colsOcultas.has(key);
  const columnas = enCuentas ? COLUMNAS_CUENTAS : COLUMNAS_PERSONAL;
  const colFiltrosActivos = Object.values(colFiltros).filter((v) => {
    if (typeof v === 'string') return v !== '';
    const objeto = v as Record<string, string>;
    return 'desde' in objeto ? fechaActiva(objeto as unknown as FiltroFecha) : numeroActivo(objeto as unknown as FiltroNumero);
  }).length;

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
      onLoaded(true);
    } catch (err) {
      if (projectRef.current !== projectId) return;
      setError(err instanceof Error ? err.message : 'No fue posible cargar el personal.');
      onLoaded(false);
    }
  }, [projectId, isEnabled, onLoaded]);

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
    setPendiente('');
    setColFiltros({});
    void load();
  }, [load]);

  // Cambiar de sección cierra la ficha, suelta el filtro de la otra y
  // descarta los filtros de columna (son distintas de una sección a otra).
  useEffect(() => {
    setDrawer(null);
    setNotice('');
    setPendiente((prev) => (PENDIENTES.find((p) => p.key === prev)?.seccion === seccion ? prev : ''));
    setColFiltros({});
  }, [seccion]);

  useEffect(() => setPage(1), [seccion, search, cargo, municipio, documentos, estado, periodo, pendiente, orden, colFiltros]);

  const all = contratistas ?? [];
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const cargos = useMemo(() => unique(all.map((c) => c.cargo)), [contratistas]);
  const municipios = useMemo(() => unique(all.map((c) => c.municipio)), [contratistas]);

  const estadoDe = (c: Contratista) => cuentaVisible(c, periodo)?.estado ?? SIN_CUENTA;
  const pendienteActivo = PENDIENTES.find((p) => p.key === pendiente && p.seccion === seccion);
  const base = all.filter((c) => {
    if (pendienteActivo && !pendienteActivo.test(c)) return false;
    if (cargo && c.cargo !== cargo) return false;
    if (municipio && c.municipio !== municipio) return false;
    if (!enCuentas && documentos && c.documentosCompletos !== documentos) return false;
    const query = normalizeText(search);
    if (query && !normalizeText(`${fullName(c)} ${c.cedula} ${c.numeroContrato} ${c.celular} ${c.celular2}`).includes(query)) return false;

    if (!enCuentas) {
      const f = colFiltros;
      if (!coincideTexto(`${c.celular} ${c.celular2}`, (f.celular as string) ?? '')) return false;
      if (!coincideTexto(c.numeroContrato, (f.numeroContrato as string) ?? '')) return false;
      if (!coincideTexto(c.observaciones, (f.observaciones as string) ?? '')) return false;
      if (!coincideNumero(c.honorarios, f.honorarios as FiltroNumero)) return false;
      if (!coincideFecha(c.fechaSolicitudDocumentos, f.fechaSolicitudDocumentos as FiltroFecha)) return false;
      if (!coincideFecha(c.fechaSolicitudJuridica, f.fechaSolicitudJuridica as FiltroFecha)) return false;
      if (!coincideFecha(c.fechaRecepcionContrato, f.fechaRecepcionContrato as FiltroFecha)) return false;
      if (!coincideFecha(c.fechaInicio, f.fechaInicio as FiltroFecha)) return false;
      if (f.checklist) {
        const completo = avanceChecklist(c) === CHECKLIST_CONTRATISTA.length;
        if (f.checklist === 'completo' && !completo) return false;
        if (f.checklist === 'incompleto' && completo) return false;
      }
      if (f.cuentas) {
        const previstas = cuentasPrevistas(c);
        const coincideConteo = previstas === null || c.cuentas.length === previstas;
        if (f.cuentas === 'coincide' && !coincideConteo) return false;
        if (f.cuentas === 'no_coincide' && coincideConteo) return false;
      }
    } else {
      const f = colFiltros;
      const hayFiltroDeCuenta = fechaActiva(f.fechaRecepcion as FiltroFecha) || fechaActiva(f.fechaDevolucion as FiltroFecha)
        || Boolean(f.motivoDevolucion) || fechaActiva(f.fechaRecepcionCorregida as FiltroFecha) || fechaActiva(f.fechaAprobacionEjecucion as FiltroFecha)
        || fechaActiva(f.fechaAprobacionJuridica as FiltroFecha) || fechaActiva(f.fechaEnvioPago as FiltroFecha) || Boolean(f.devoluciones);
      if (hayFiltroDeCuenta) {
        const cuenta = cuentaVisible(c, periodo);
        if (!cuenta) return false;
        if (!coincideFecha(cuenta.fechaRecepcion, f.fechaRecepcion as FiltroFecha)) return false;
        if (!coincideFecha(cuenta.fechaDevolucion, f.fechaDevolucion as FiltroFecha)) return false;
        if (!coincideTexto(cuenta.motivoDevolucion, (f.motivoDevolucion as string) ?? '')) return false;
        if (!coincideFecha(cuenta.fechaRecepcionCorregida, f.fechaRecepcionCorregida as FiltroFecha)) return false;
        if (!coincideFecha(cuenta.fechaAprobacionEjecucion, f.fechaAprobacionEjecucion as FiltroFecha)) return false;
        if (!coincideFecha(cuenta.fechaAprobacionJuridica, f.fechaAprobacionJuridica as FiltroFecha)) return false;
        if (!coincideFecha(cuenta.fechaEnvioPago, f.fechaEnvioPago as FiltroFecha)) return false;
        if (f.devoluciones) {
          const conDevolucion = cuenta.devoluciones.length > 0;
          if (f.devoluciones === 'con' && !conDevolucion) return false;
          if (f.devoluciones === 'sin' && conDevolucion) return false;
        }
      }
    }
    return true;
  });
  const visible = enCuentas && estado ? base.filter((c) => estadoDe(c) === estado) : base;
  const countByEstado = (e: string) => base.filter((c) => estadoDe(c) === e).length;

  const aprobadas = all.filter((c) => ['Aprobada', 'Enviada a pago', 'Pagada'].includes(estadoDe(c))).length;
  const total = all.length;
  const completos = all.filter((c) => c.documentosCompletos === 'Sí').length;
  const recibidos = all.filter((c) => c.fechaRecepcionContrato).length;
  // Crecimiento real: quienes inician este mes frente a los que ya estaban.
  const nuevos = all.filter((c) => c.fechaInicio?.startsWith(todayIso().slice(0, 7))).length;
  const crecimiento = nuevos > 0 && total > nuevos ? Math.round((nuevos / (total - nuevos)) * 100) : 0;
  const incompletas = all.filter((c) => {
    const cuenta = cuentaVisible(c, periodo);
    return cuenta !== null && camposFaltantes(cuenta).length > 0;
  }).length;
  const hoy = todayIso();
  const pendientes: Pendiente[] = PENDIENTES
    .filter((p) => p.seccion !== 'arl' || canView('arl'))
    .map(({ key, label, test, tramite }) => {
      const personas = all.filter(test);
      return { key, label, count: personas.length, enRojo: tramite ? personas.filter((c) => tramite(c, hoy)?.color === 'rojo').length : 0 };
    })
    .filter((p) => p.count > 0);

  // Con un pendiente elegido manda ese trámite; si no, el más atrasado de los
  // que se ven en la sección. Exportar conserva el orden de la lista.
  const atrasoDe = (c: Contratista) => pesoAtraso(
    pendienteActivo?.tramite ? pendienteActivo.tramite(c, hoy)
      : enCuentas ? tramiteCuenta(cuentaVisible(c, periodo), hoy)
      : masAtrasado([tramiteDocumentos(c, hoy), tramiteJuridica(c, hoy), tramiteArl(c, hoy), tramiteSubsanacion(c.observacionesPendientes, hoy)]));
  const ordenados = orden === 'lista' ? visible
    : visible.map((c) => ({ c, atraso: atrasoDe(c) })).sort((a, b) => b.atraso - a.atraso).map(({ c }) => c);

  const pages = Math.max(1, Math.ceil(visible.length / POR_PAGINA));
  const currentPage = Math.min(page, pages); // al eliminar o filtrar puede quedar fuera de rango
  const offset = (currentPage - 1) * POR_PAGINA;
  const rows = ordenados.slice(offset, offset + POR_PAGINA);
  const firstPage = Math.max(1, Math.min(currentPage - 2, pages - 4));
  const pageNumbers = Array.from({ length: Math.min(5, pages) }, (_, i) => firstPage + i);

  const selectPendiente = (key: string) => {
    const target = PENDIENTES.find((p) => p.key === key);
    if (!target) return;
    setSearch(''); setCargo(''); setMunicipio(''); setDocumentos(''); setEstado(''); setPeriodo('');
    setColFiltros({});
    setPendiente(key);
    onSeccion(target.seccion);
  };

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

  const handleDeleteCuenta = async (c: Contratista, cuenta: CuentaCobro) => {
    if (!window.confirm(`¿Eliminar la cuenta de ${fmtPeriodo(cuenta.periodo)} de ${fullName(c)}? Esta acción no se puede deshacer.`)) return;
    setSavingId(cuenta.id);
    setError('');
    setNotice('');
    try {
      await contratacionRequest('DELETE', { kind: 'contratacionCuenta', id: cuenta.id });
      await load();
      setNotice(`Se eliminó la cuenta de ${fmtPeriodo(cuenta.periodo)} de ${fullName(c)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible eliminar la cuenta.');
    } finally {
      setSavingId(null);
    }
  };

  // En Cuentas abre de una vez la cuenta que muestra la fila (o una nueva).
  const openRow = (c: Contratista) => {
    if (!enCuentas || !editable) return setDrawer({ id: c.id });
    const cuenta = cuentaVisible(c, periodo);
    setDrawer({ id: c.id, cuenta: cuenta ? { id: cuenta.id, form: {} } : { id: null, form: { periodo: periodo || todayIso().slice(0, 7) } } });
  };
  // Los controles de la fila y la selección de texto no abren la ficha.
  const handleRowClick = (event: React.MouseEvent, c: Contratista) => {
    if ((event.target as Element).closest('button, select, a, input') || window.getSelection()?.toString()) return;
    openRow(c);
  };

  const handleExport = async (personas: Contratista[]) => {
    try {
      await exportarExcel(personas, periodo, currentProject?.name ?? 'proyecto');
    } catch {
      setError('No fue posible generar el Excel.');
    }
  };

  // Lee de una vez la carpeta_drive de todos los que la tengan vinculada
  // (p. ej. tras un backfill masivo) en vez de abrir la ficha de cada uno.
  // El servidor reparte un presupuesto de tiempo entre todos por llamada
  // (ver leerCarpetaDelContratista) y cada pasada retoma desde el principio
  // -- a quien ya quedó leído solo le toca listar de nuevo (rápido) -- así
  // que esto repite la petición hasta que diga que ya terminó con todos.
  const handleReleerCarpetas = async () => {
    setError('');
    setReleyendoCarpetas({ pasada: 1, total: 0 });
    try {
      let listo = false;
      let pasada = 1;
      while (!listo) {
        const resultado = await contratacionRequest<{ total: number; procesados: number; listo: boolean }>('POST', {}, {
          kind: 'contratistaDocumentosGenerales', data: { projectId: Number(projectId) },
        });
        listo = resultado.listo;
        setReleyendoCarpetas(listo ? null : { pasada: ++pasada, total: resultado.total });
      }
      setNotice('Se releyeron todas las carpetas de Drive vinculadas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible releer las carpetas de Drive.');
    } finally {
      setReleyendoCarpetas(null);
    }
  };

  if (enabledProjectIds === null) {
    return <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" />;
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
  const secondary = 'inline-flex items-center gap-2 rounded-xl border border-blue-100 bg-white px-3.5 py-2 text-[13px]! font-semibold! text-[#12295a] shadow-sm shadow-blue-900/5 hover:border-blue-300 hover:text-blue-700 disabled:opacity-50';
  // Cuántas columnas de cuenta están visibles ahora mismo: la fila "Sin cuenta" ocupa esas mismas.
  const colSpanSinCuenta = Math.max(1, COLUMNAS_CUENTAS.filter((col) => col.key !== 'cargoMunicipio' && colVisible(col.key)).length);

  return (
    <div id="view-contratacion" className="mx-auto max-w-[110rem] space-y-3.5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-100 to-blue-200/80 text-blue-600">{enArl ? <ShieldCheck className="h-10 w-10" /> : enCuentas ? <CircleDollarSign className="h-10 w-10" /> : <Handshake className="h-11 w-11" />}</div>
          <div>
            <h2 className="text-3xl font-extrabold tracking-tight text-[#0b1a3a]">{enArl ? 'ARL' : enCuentas ? 'Cuentas de cobro' : 'Personal'}</h2>
            <p className="mt-0.5 text-sm text-slate-600">{enArl ? 'Afiliación a la ARL del personal de' : enCuentas ? 'Cuentas de cobro del personal de' : 'Personal contratado de'} {currentProject?.name}.</p>
          </div>
        </div>
        <div className="ml-auto flex min-w-0 flex-col items-end gap-2">
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-3">
            <PendientesBell pendientes={pendientes} onSelect={selectPendiente} />
            {topBar}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Dropdown label="Exportar" disabled={total === 0} buttonClass={secondary} button={<><Upload className="h-4 w-4 text-blue-600" /> Exportar <ChevronDown className="h-4 w-4" /></>}>
              {(close) => (
                <>
                  <button type="button" onClick={() => { close(); void handleExport(all); }} className={MENU_ITEM}>Excel: todo el personal ({total})</button>
                  <button type="button" disabled={visible.length === 0} onClick={() => { close(); void handleExport(visible); }} className={`${MENU_ITEM} disabled:opacity-50`}>Excel: lo filtrado ({visible.length})</button>
                </>
              )}
            </Dropdown>
            {!enArl && (
              <Dropdown label="Columnas" buttonClass={secondary} button={<><SlidersHorizontal className="h-4 w-4 text-blue-600" /> Columnas <ChevronDown className="h-4 w-4" /></>}>
                {() => (
                  <div className="max-h-72 w-60 overflow-y-auto p-1">
                    <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Mostrar columnas</p>
                    {columnas.map((col) => (
                      <label key={col.key} className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px]! text-slate-700 hover:bg-blue-50">
                        <input type="checkbox" checked={colVisible(col.key)} onChange={() => toggleCol(col.key)} className="h-3.5 w-3.5 accent-blue-600" />
                        {col.label}
                      </label>
                    ))}
                  </div>
                )}
              </Dropdown>
            )}
            {editable && seccion === 'personal' && user.isAdmin && (
              <button
                type="button" onClick={() => void handleReleerCarpetas()} disabled={Boolean(releyendoCarpetas)} title="Lee de una vez la carpeta de Drive de todos los que la tengan vinculada, en vez de uno por uno desde su ficha."
                className={`${secondary} disabled:opacity-50`}
              >
                {releyendoCarpetas ? <Loader2 className="h-4 w-4 animate-spin text-blue-600" /> : <ScanText className="h-4 w-4 text-blue-600" />}
                {releyendoCarpetas ? `Releyendo carpetas… (pasada ${releyendoCarpetas.pasada})` : 'Releer carpetas de Drive'}
              </button>
            )}
            {editable && seccion === 'personal' && (
              <>
                <button type="button" onClick={() => setIsImportOpen(true)} className={secondary}><Download className="h-4 w-4 text-blue-600" /> Importar</button>
                <button type="button" onClick={() => setDrawer({ id: null })} className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-[#0b6bff] px-4 py-2 text-[13px]! font-bold! text-white shadow-md shadow-blue-600/25 hover:from-blue-700 hover:to-blue-600"><Plus className="h-4 w-4" /> Nuevo contratista</button>
              </>
            )}
          </div>
        </div>
      </div>

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700" role="alert">{error}</p>}
      {notice && <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800" role="status">{notice}</p>}

      {enArl ? (contratistas !== null && (
        <ArlPanel
          contratistas={all}
          projectId={projectId}
          projectName={currentProject?.name ?? 'proyecto'}
          puedeVer={canView('arl')}
          puedeLlenar={canEdit('arl')}
          puedeDescargar={canEdit('arl_afiliacion')}
          esAdmin={user.isAdmin}
          onChanged={load}
        />
      )) : <>
      {contratistas !== null && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {enCuentas ? (
            <>
              <Kpi tone="orange" icon={CircleCheck} label="Cuentas aprobadas" parte={aprobadas} total={total} title={periodo ? fmtPeriodo(periodo) : 'Última cuenta de cada persona'} />
              <Kpi tone="green" icon={CircleDollarSign} label="Cuentas pagadas" parte={all.filter((c) => estadoDe(c) === 'Pagada').length} total={total} title={periodo ? fmtPeriodo(periodo) : 'Última cuenta de cada persona'} />
              <Kpi tone="teal" icon={CalendarClock} label="Cuentas devueltas" value={String(all.filter((c) => estadoDe(c) === 'Devuelta con observaciones').length)} hint="Esperando corrección" />
              <Kpi tone="violet" icon={FileCheck} label="Datos por completar" value={String(incompletas)} hint="Cuentas con campos obligatorios vacíos" />
            </>
          ) : (
            <>
              <Kpi tone="blue" icon={Users} label="Personal" value={String(total)} hint={`${fmtMoney(all.reduce((sum, c) => sum + (c.honorarios ?? 0), 0))} al mes`}
                trend={crecimiento > 0 ? { text: `${crecimiento}%`, title: `${nuevos} inician este mes` } : undefined} />
              <Kpi tone="green" icon={FileCheck} label="Documentos completos" parte={completos} total={total} title={`${all.filter((c) => c.documentosCompletos === 'No').length} marcados en No`} />
              <Kpi tone="violet" icon={Scale} label="Contratos recibidos" parte={recibidos} total={total} />
              <Kpi tone="teal" icon={CalendarClock} label="En jurídica" value={String(all.filter((c) => c.fechaSolicitudJuridica && !c.fechaRecepcionContrato).length)} hint="Esperando contrato" />
            </>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-white bg-white shadow-lg shadow-blue-900/5">
        <div className="flex flex-wrap items-center gap-2 p-3.5">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre, cédula o contrato..." aria-label="Buscar" className="w-full rounded-full border border-blue-100 bg-white py-2 pl-10 pr-3 text-[13px]! text-slate-800 outline-none focus:border-blue-500" />
          </div>
          <FilterSelect label="Cargo" value={cargo} onChange={setCargo} opciones={[{ value: '', label: 'Todos los cargos' }, ...aOpciones(cargos)]} />
          <FilterSelect label="Municipio" value={municipio} onChange={setMunicipio} opciones={[{ value: '', label: 'Todos los municipios' }, ...aOpciones(municipios)]} />
          {!enCuentas ? (
            <FilterSelect label="Documentos completos" value={documentos} onChange={setDocumentos} opciones={[{ value: '', label: 'Documentos: todos' }, ...aOpciones(DOCUMENTOS_OPCIONES)]} />
          ) : (
            <label className="flex items-center gap-1.5 rounded-xl border border-blue-100 bg-white py-2 pl-3 pr-2.5 text-[12px]! font-semibold! text-[#12295a]">
              <span className="text-slate-500">Mes</span>
              <input
                type="month" value={periodo} title="Filtrar por mes (vacío = última cuenta de cada persona)"
                onChange={(e) => { setPeriodo(e.target.value); setEstado(''); }} className="text-[12px]! font-semibold! text-[#12295a] outline-none"
              />
              {periodo && <button type="button" onClick={() => { setPeriodo(''); setEstado(''); }} aria-label="Quitar filtro de mes"><X className="h-3.5 w-3.5 text-slate-400" /></button>}
            </label>
          )}
          <FilterSelect label="Orden" value={orden} onChange={(v) => setOrden(v === 'lista' ? 'lista' : 'atraso')} opciones={[{ value: 'atraso', label: 'Más atrasados primero' }, { value: 'lista', label: 'Orden de la lista' }]} />
          {pendienteActivo && (
            <button type="button" onClick={() => setPendiente('')} aria-label={`Quitar filtro ${pendienteActivo.label}`} className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1.5 text-xs! font-semibold! text-red-700 hover:bg-red-100">{pendienteActivo.label} <X className="h-3.5 w-3.5" /></button>
          )}
          {colFiltrosActivos > 0 && (
            <button type="button" onClick={() => setColFiltros({})} aria-label="Quitar filtros de columna" className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1.5 text-xs! font-semibold! text-red-700 hover:bg-red-100">
              {colFiltrosActivos} filtro{colFiltrosActivos === 1 ? '' : 's'} de columna <X className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="ml-auto whitespace-nowrap rounded-full bg-[#eef4ff] px-3 py-1 text-[13px] font-semibold text-[#12295a]">{visible.length} de {total}</span>
        </div>

        {enCuentas && all.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3.5 pb-3">
            {[...ESTADOS_CUENTA, SIN_CUENTA].map((e) => {
              const count = countByEstado(e);
              if (count === 0 && estado !== e) return null;
              return (
                <button key={e} type="button" aria-pressed={estado === e} onClick={() => setEstado(estado === e ? '' : e)} className={`rounded-full border px-2.5 py-1 text-[11px]! font-semibold! ${ESTADO_STYLE[e] ?? 'border-dashed border-slate-300 bg-white text-slate-500'} ${estado === e ? 'ring-2 ring-blue-600 ring-offset-1' : ''}`}>
                  {e} <span className="ml-1 font-mono">{count}</span>
                </button>
              );
            })}
          </div>
        )}

        {contratistas === null && !error && <div className="p-10"><div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" /></div>}
        {contratistas !== null && visible.length === 0 && (
          <p className="p-10 text-center text-xs text-slate-500">
            {all.length === 0 ? 'Este proyecto aún no tiene personal. Impórtalo desde Google Sheets o Excel, o agrégalo a mano.' : 'Nadie coincide con los filtros.'}
          </p>
        )}

        {visible.length > 0 && (
          <div className="overflow-x-auto scroll-shadow-x">
            <table className="w-full border-separate border-spacing-0">
              <thead className="bg-[#eff5ff]">
                <tr>
                  <th className={`${TH} bg-[#eff5ff] pl-4 sm:sticky sm:left-0 sm:z-10`}>Contratista</th>
                  <th className={TH}>Acciones</th>
                  {columnas.map((col) => colVisible(col.key) && <th key={col.key} className={`${TH}${col.key === 'honorarios' ? ' text-right' : ''}`}>{col.label}</th>)}
                </tr>
                <tr>
                  <th className="border-b border-blue-100 bg-[#eff5ff] px-2 py-1.5 pl-4 sm:sticky sm:left-0 sm:z-10" />
                  <th className="border-b border-blue-100 bg-[#eff5ff] px-2 py-1.5" />
                  {columnas.map((col) => colVisible(col.key) && (
                    <th key={col.key} className="border-b border-blue-100 bg-[#eff5ff] px-2 py-1.5 align-top font-normal">
                      {col.filtro && (
                        <FiltroColumna tipo={col.filtro} value={colFiltros[col.key]} onChange={(v) => setColFiltros((prev) => ({ ...prev, [col.key]: v }))} />
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const cuenta = cuentaVisible(c, periodo);
                  return (
                    <tr key={c.id} onClick={(e) => handleRowClick(e, c)} className="group cursor-pointer hover:bg-[#f6f9ff]">
                      <td className={`${TD} min-w-56 bg-white pl-4 group-hover:bg-[#f6f9ff] sm:sticky sm:left-0 sm:z-10`}>
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-500" aria-hidden="true"><User className="h-4 w-4 fill-current" /></span>
                          <div className="min-w-0">
                            <button type="button" onClick={() => openRow(c)} className="text-left text-[11.5px]! font-bold! leading-tight! text-[#0b1a3a] hover:text-blue-700 hover:underline">{fullName(c)}</button>
                            <p className="text-[11px] text-slate-500">{c.numeroContrato ? `Contrato ${c.numeroContrato}` : 'Sin No. de contrato'} · {c.cedula ? `C.C. ${c.cedula}` : 'Sin cédula'}</p>
                          </div>
                        </div>
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => openRow(c)} aria-label={`${editable ? 'Editar' : 'Ver'} a ${fullName(c)}`} className="inline-flex items-center gap-1.5 rounded-lg border border-blue-100 bg-[#f6f9ff] px-2.5 py-1 text-[11px]! font-semibold! text-[#12295a] hover:border-blue-400 hover:text-blue-700">
                            {editable ? <Pencil className="h-3 w-3" /> : <Eye className="h-3 w-3" />} {editable ? 'Editar' : 'Ver'}
                          </button>
                          {canDelete && (!enCuentas || cuenta) && (
                            <button type="button" onClick={() => void (enCuentas && cuenta ? handleDeleteCuenta(c, cuenta) : handleDelete(c))} disabled={savingId !== null} title="Eliminar"
                              aria-label={enCuentas && cuenta ? `Eliminar cuenta de ${fmtPeriodo(cuenta.periodo)} de ${fullName(c)}` : `Eliminar a ${fullName(c)}`}
                              className="rounded-lg border border-blue-100 bg-[#f6f9ff] p-1.5 text-[#12295a] hover:border-rose-300 hover:text-rose-600 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" /></button>
                          )}
                        </div>
                      </td>
                      {colVisible('cargoMunicipio') && (
                        <td className={`${TD} min-w-40 text-[11px]! font-semibold leading-tight`}>{c.cargo || '—'}<p className="text-[10.5px] font-normal text-slate-600">{c.municipio || '—'}</p></td>
                      )}
                      {!enCuentas ? (
                        <>
                          {colVisible('celular') && <td className={`${TD} whitespace-nowrap font-medium`}>{c.celular || '—'}{c.celular2 && <p className="text-[11px] text-slate-500">{c.celular2}</p>}</td>}
                          {colVisible('honorarios') && <td className={`${TD} whitespace-nowrap text-right font-bold text-[#1d4697]`}>{fmtMoney(c.honorarios)}</td>}
                          {colVisible('fechaSolicitudDocumentos') && <td className={TD}>{fmtDate(c.fechaSolicitudDocumentos)}</td>}
                          {colVisible('documentosCompletos') && (
                            <td className={TD}>
                              <PillSelect label={`Documentos completos de ${fullName(c)}`} value={c.documentosCompletos} options={DOCUMENTOS_OPCIONES} style={DOCUMENTOS_STYLE} disabled={!editable || savingId !== null}
                                onChange={(next) => void quickSave(c.id, { kind: 'contratista', id: Number(c.id), data: { documentosCompletos: next } })} />
                              <Semaforo tramite={tramiteDocumentos(c, hoy)} />
                            </td>
                          )}
                          {colVisible('fechaSolicitudJuridica') && <td className={TD}>{fmtDate(c.fechaSolicitudJuridica)}<Semaforo tramite={tramiteJuridica(c, hoy)} /></td>}
                          {colVisible('fechaRecepcionContrato') && <td className={TD}>{fmtDate(c.fechaRecepcionContrato)}</td>}
                          {colVisible('numeroContrato') && <td className={`${TD} whitespace-nowrap`}>{c.numeroContrato || '—'}</td>}
                          {colVisible('fechaInicio') && <td className={TD}>{fmtDate(c.fechaInicio)}</td>}
                          {colVisible('checklist') && <td className={TD}><ResumenChecklist contratista={c} onOpen={() => setDrawer({ id: c.id, tab: 'checklist' })} /><Semaforo tramite={tramiteArl(c, hoy)} prefijo="ARL" /></td>}
                          {colVisible('cuentas') && <td className={`${TD} whitespace-nowrap`}><ConteoCuentas contratista={c} /></td>}
                          {colVisible('observaciones') && <td className={TD}><Clamp text={c.observaciones} /><Semaforo tramite={tramiteSubsanacion(c.observacionesPendientes, hoy)} prefijo="Por subsanar" /></td>}
                        </>
                      ) : cuenta ? (
                        <>
                          {colVisible('cuenta') && <td className={`${TD} whitespace-nowrap`}>No. {cuenta.numero}<p className="text-[11px] text-slate-500">{fmtPeriodo(cuenta.periodo)}</p></td>}
                          {colVisible('estado') && (
                            <td className={TD}>
                              <PillSelect label={`Estado de la cuenta de ${fullName(c)}`} value={cuenta.estado} options={ESTADOS_CUENTA.filter((e) => !ESTADOS_DE_DEVOLUCION.includes(e) || e === cuenta.estado)} style={ESTADO_STYLE} disabled={!editable || savingId !== null} onChange={(next) => handleEstado(c, cuenta, next)} />
                              <Faltantes cuenta={cuenta} onOpen={() => openRow(c)} />
                            </td>
                          )}
                          {colVisible('fechaRecepcion') && <td className={TD}>{fmtDate(cuenta.fechaRecepcion)}</td>}
                          {colVisible('fechaDevolucion') && <td className={TD}>{fmtDate(cuenta.fechaDevolucion)}<Semaforo tramite={tramiteCuenta(cuenta, hoy)} /></td>}
                          {colVisible('motivoDevolucion') && <td className={TD}><Clamp text={cuenta.motivoDevolucion} /></td>}
                          {colVisible('fechaRecepcionCorregida') && <td className={TD}>{fmtDate(cuenta.fechaRecepcionCorregida)}</td>}
                          {colVisible('fechaAprobacionEjecucion') && <td className={TD}>{fmtDate(cuenta.fechaAprobacionEjecucion)}</td>}
                          {colVisible('fechaAprobacionJuridica') && <td className={TD}>{fmtDate(cuenta.fechaAprobacionJuridica)}</td>}
                          {colVisible('fechaEnvioPago') && <td className={TD}>{fmtDate(cuenta.fechaEnvioPago)}</td>}
                          {colVisible('devoluciones') && <td className={TD}><ResumenDevoluciones devoluciones={cuenta.devoluciones} /></td>}
                        </>
                      ) : (
                        <td className={`${TD} text-slate-400`} colSpan={colSpanSinCuenta}>
                          {SIN_CUENTA}{periodo ? ` en ${fmtPeriodo(periodo)}` : ''}
                          {editable && <button type="button" onClick={() => setDrawer({ id: c.id, cuenta: { id: null, form: { periodo: periodo || todayIso().slice(0, 7) } } })} className="ml-2 text-xs! font-semibold! text-blue-700 hover:underline">Agregar</button>}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {visible.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <p className="flex items-center gap-2.5 text-[13px] font-medium text-[#12295a]" aria-live="polite"><Info className="h-4 w-4 fill-blue-600 text-white" /> Mostrando {offset + 1} - {offset + rows.length} de {visible.length} registros</p>
            {pages > 1 && (
              <nav aria-label="Páginas" className="flex items-center gap-1.5">
                <button type="button" aria-label="Página anterior" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className={PAGE_BUTTON}><ChevronLeft className="h-4 w-4" /></button>
                {pageNumbers.map((n) => (
                  <button key={n} type="button" aria-label={`Página ${n}`} aria-current={n === currentPage ? 'page' : undefined} onClick={() => setPage(n)} className={n === currentPage ? `${PAGE_BUTTON} border-blue-600! bg-blue-600! text-white!` : PAGE_BUTTON}>{n}</button>
                ))}
                <button type="button" aria-label="Página siguiente" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)} className={PAGE_BUTTON}><ChevronRight className="h-4 w-4" /></button>
              </nav>
            )}
          </div>
        )}
      </div>

      </>}

      {drawer && (drawer.id === null || drawerContratista) && (
        <ContratistaDrawer
          key={drawer.id ?? 'new'}
          contratista={drawerContratista}
          projectId={projectId}
          canEdit={editable}
          canDelete={canDelete}
          cargos={cargos}
          municipios={municipios}
          seccion={seccion}
          initialCuenta={drawer.cuenta}
          initialTab={drawer.tab}
          initialNotice={drawer.notice}
          onClose={() => setDrawer(null)}
          onCreated={(id) => setDrawer({ id, notice: 'Contratista creado.' })}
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

const PAGE_BUTTON = 'flex h-8 min-w-8 items-center justify-center rounded-full border border-blue-100 bg-white px-2 text-[13px]! font-semibold! text-[#12295a] shadow-sm shadow-blue-900/5 hover:border-blue-400 disabled:opacity-40';

const KPI_TONES = {
  blue: { border: 'border-l-blue-600', bg: 'from-blue-50/60', icon: 'bg-blue-100 text-blue-600', track: 'bg-blue-100', bar: 'from-blue-400 to-blue-600' },
  green: { border: 'border-l-emerald-500', bg: 'from-emerald-50/70', icon: 'bg-emerald-100 text-emerald-600', track: 'bg-emerald-100', bar: 'from-emerald-300 to-emerald-500' },
  violet: { border: 'border-l-violet-500', bg: 'from-violet-50/70', icon: 'bg-violet-100 text-violet-600', track: 'bg-violet-100', bar: 'from-violet-300 to-violet-500' },
  orange: { border: 'border-l-orange-400', bg: 'from-orange-50/80', icon: 'bg-orange-100 text-orange-500', track: 'bg-orange-100', bar: 'from-amber-300 to-orange-400' },
  teal: { border: 'border-l-teal-400', bg: 'from-teal-50/70', icon: 'bg-teal-100 text-teal-600', track: 'bg-teal-100', bar: 'from-teal-300 to-teal-500' },
};

// Con `parte` y `total` muestra "parte / total" y su barra de avance.
const Kpi: React.FC<{
  tone: keyof typeof KPI_TONES; icon: LucideIcon; label: string; title?: string;
  value?: string; hint?: string; trend?: { text: string; title: string }; parte?: number; total?: number;
}> = ({ tone, icon: Icon, label, title, value, hint, trend, parte, total }) => {
  const t = KPI_TONES[tone];
  const pct = parte === undefined ? null : total ? Math.round((parte / total) * 100) : 0;
  return (
    <div title={title} className={`flex items-start gap-3 rounded-2xl border-l-[3px] bg-gradient-to-br to-white p-3.5 shadow-md shadow-blue-900/5 ${t.border} ${t.bg}`}>
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${t.icon}`}><Icon className={`h-6 w-6 ${tone === 'blue' ? 'fill-current' : ''}`} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-[#12295a]">{label}</p>
        <p className="mt-1 flex items-center gap-2 text-2xl font-extrabold leading-none text-[#0b1a3a]">
          {pct === null ? value : `${parte} / ${total}`}
          {trend && <span title={trend.title} className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-600"><ArrowUp className="h-3 w-3" /> {trend.text}</span>}
        </p>
        <p className="mt-2 text-[12px] font-medium text-slate-600">{pct === null ? hint : `${pct}% del total`}</p>
        {pct !== null && (
          <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className={`mt-1.5 h-1.5 overflow-hidden rounded-full ${t.track}`}>
            <div className={`h-full rounded-full bg-gradient-to-r ${t.bar}`} style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
    </div>
  );
};

// El control de la fila de filtros bajo el encabezado, según el tipo de esa columna.
const FiltroColumna: React.FC<{
  tipo: TipoFiltroColumna;
  value: string | FiltroFecha | FiltroNumero | undefined;
  onChange: (v: string | FiltroFecha | FiltroNumero) => void;
}> = ({ tipo, value, onChange }) => {
  const inputClass = 'rounded-lg border border-blue-100 bg-white text-slate-700 outline-none focus:border-blue-500';
  if (tipo === 'texto') {
    return <input type="text" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="Buscar..." className={`${inputClass} w-full min-w-[6.5rem] px-2 py-1 text-[11px]!`} />;
  }
  if (tipo === 'numero') {
    const v = (value as FiltroNumero) ?? { min: '', max: '' };
    return (
      <div className="flex items-center gap-1">
        <input type="number" value={v.min} onChange={(e) => onChange({ ...v, min: e.target.value })} placeholder="Mín" className={`${inputClass} w-14 px-1.5 py-1 text-[10.5px]!`} />
        <span className="text-slate-400">–</span>
        <input type="number" value={v.max} onChange={(e) => onChange({ ...v, max: e.target.value })} placeholder="Máx" className={`${inputClass} w-14 px-1.5 py-1 text-[10.5px]!`} />
      </div>
    );
  }
  if (tipo === 'fecha') {
    const v = (value as FiltroFecha) ?? { desde: '', hasta: '' };
    return (
      <div className="flex items-center gap-1">
        <input type="date" value={v.desde} onChange={(e) => onChange({ ...v, desde: e.target.value })} className={`${inputClass} w-[6.4rem] px-1 py-1 text-[10px]!`} />
        <span className="text-slate-400">–</span>
        <input type="date" value={v.hasta} onChange={(e) => onChange({ ...v, hasta: e.target.value })} className={`${inputClass} w-[6.4rem] px-1 py-1 text-[10px]!`} />
      </div>
    );
  }
  const opciones = tipo === 'checklist'
    ? [{ value: '', label: 'Checklist: todos' }, { value: 'completo', label: 'Completo' }, { value: 'incompleto', label: 'Incompleto' }]
    : tipo === 'cuentasPrevistas'
    ? [{ value: '', label: 'Cuentas: todas' }, { value: 'coincide', label: 'Coincide con lo esperado' }, { value: 'no_coincide', label: 'No coincide' }]
    : [{ value: '', label: 'Devoluciones: todas' }, { value: 'con', label: 'Con devolución' }, { value: 'sin', label: 'Sin devolución' }];
  return (
    <select value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} className={`${inputClass} w-full px-1.5 py-1 text-[10.5px]! font-semibold!`}>
      {opciones.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
};

const FilterSelect: React.FC<{ label: string; value: string; onChange: (value: string) => void; opciones: Opcion[] }> = (props) => (
  <ListaDesplegable {...props} className="max-w-40 rounded-xl border border-blue-100 bg-white py-2 pl-3 pr-2.5 text-[12px]! font-semibold! text-[#12295a] outline-none focus:border-blue-500 2xl:max-w-48" />
);

const PillSelect: React.FC<{
  label: string; value: string; options: readonly string[]; style: Record<string, string>; disabled: boolean; onChange: (value: string) => void;
}> = ({ label, value, options, style, disabled, onChange }) => (
  <ListaDesplegable label={label} value={value} opciones={aOpciones(options)} disabled={disabled} onChange={onChange}
    className={`max-w-52 whitespace-nowrap rounded-xl border py-1 pl-3 pr-2 text-[11px]! font-semibold! outline-none ${style[value] ?? ''}`} />
);

// Debajo del dato de la celda.
const Semaforo: React.FC<{ tramite: Tramite | null; prefijo?: string }> = ({ tramite, prefijo }) => (
  tramite ? <div className="mt-1"><SemaforoTramite tramite={tramite} prefijo={prefijo} /></div> : null
);

const Faltantes: React.FC<{ cuenta: CuentaCobro; onOpen: () => void }> = ({ cuenta, onOpen }) => {
  const total = camposFaltantes(cuenta).length;
  if (total === 0) return null;
  return <button type="button" onClick={onOpen} className="mt-1 block text-amber-700 hover:underline"><span className="text-[11px] font-semibold">{total === 1 ? 'Falta 1 dato' : `Faltan ${total} datos`}</span></button>;
};

// "2 de 7": las que lleva y las que serían según las fechas del contrato.
const ConteoCuentas: React.FC<{ contratista: Contratista }> = ({ contratista: c }) => {
  const previstas = cuentasPrevistas(c);
  const lleva = c.cuentas.length;
  if (previstas === null) return <>{lleva} {lleva === 1 ? 'cuenta' : 'cuentas'}</>;
  return (
    <span title={c.fechaLiquidacion ? `Liquidado antes, el ${fmtDate(c.fechaLiquidacion)}` : undefined}>
      <span className={lleva > previstas ? 'font-semibold text-rose-700' : ''}>{lleva} de {previstas}</span>
      {c.fechaLiquidacion && <p className="text-[10.5px] font-semibold text-amber-700">Liquidado antes</p>}
    </span>
  );
};

// "3/4" del checklist; al pasar el cursor, lo que falta. Abre la pestaña.
// Una observación sin subsanar que mencione "ARL" es la señal de que el
// trámite está en curso con algún problema -- no que no se ha empezado.
const tieneNovedadArl = (c: Pick<Contratista, 'observaciones'>) =>
  (c.observaciones || '').split('\n').some((linea) => !linea.includes('— Subsanada') && /arl/i.test(linea));

const ResumenChecklist: React.FC<{ contratista: Contratista; onOpen: () => void }> = ({ contratista, onOpen }) => {
  const hechos = avanceChecklist(contratista);
  const total = CHECKLIST_CONTRATISTA.length;
  const faltan = CHECKLIST_CONTRATISTA.filter((punto) => !contratista.checklist?.[punto.key]).map((punto) => punto.label);
  const sinArl = !contratista.checklist?.arl;
  const conNovedadArl = sinArl && tieneNovedadArl(contratista);
  return (
    <div className="flex flex-col items-start gap-1">
      <button type="button" onClick={onOpen} title={faltan.length ? `Falta: ${faltan.join(', ')}` : 'Checklist completo'}
        aria-label={`Checklist de ${fullName(contratista)}: ${hechos} de ${total}`}
        className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px]! font-bold! ${hechos === total ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
        {hechos}/{total}
      </button>
      {sinArl && (
        <span
          title={conNovedadArl ? 'Tiene una observación sin subsanar que menciona la ARL' : 'No tiene ninguna observación sobre la ARL: el trámite no se ha empezado'}
          className={`whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px]! font-semibold! ${conNovedadArl ? 'border-orange-200 bg-orange-50 text-orange-700' : 'border-slate-200 bg-slate-50 text-slate-500'}`}
        >
          ARL: {conNovedadArl ? 'con novedad' : 'sin iniciar'}
        </span>
      )}
    </div>
  );
};

// Cuántas veces se devolvió la cuenta y si la última ya volvió corregida.
// Al pasar el cursor se ven todas, con su fecha y motivo.
const ResumenDevoluciones: React.FC<{ devoluciones: CuentaCobro['devoluciones'] }> = ({ devoluciones }) => {
  if (!devoluciones?.length) return <span className="text-slate-400">Sin devoluciones</span>;
  const ultima = devoluciones[devoluciones.length - 1];
  const detalle = devoluciones
    .map((d) => `No. ${d.numero} · ${fmtDate(d.fechaDevolucion)}${d.fechaRecepcionCorregida ? ` → corregida ${fmtDate(d.fechaRecepcionCorregida)}` : ' (pendiente)'}${d.motivo ? `: ${d.motivo}` : ''}`)
    .join('\n');
  return (
    <div className="min-w-40" title={detalle}>
      <p className="font-semibold text-rose-700">{devoluciones.length} {devoluciones.length === 1 ? 'devolución' : 'devoluciones'}</p>
      {ultima.fechaRecepcionCorregida
        ? <p className="text-[11px] text-emerald-700">{devoluciones.length === 1 ? 'Recibida corregida' : 'Todas recibidas corregidas'}</p>
        : <p className="text-[11px] font-semibold text-amber-700">No. {ultima.numero} pendiente de corrección</p>}
    </div>
  );
};

const Clamp: React.FC<{ text: string }> = ({ text }) =>
  text ? <p className="line-clamp-2 min-w-48 max-w-72" title={text}>{text}</p> : <>—</>;
