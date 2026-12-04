import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, RefreshCw, AlertTriangle, Settings, Save, Search, ChevronDown, ChevronUp, Columns3, Printer, FolderOpen } from 'lucide-react';
import { ListaDesplegable } from '../common/ListaDesplegable';
import { useAuth } from '../../auth/AuthContext';
import { SeguimientoGanttMensual } from './SeguimientoGanttMensual';

const INSUMO_COLUMNS: { key: string; label: string }[] = [
  { key: 'insumo', label: 'Insumo' },
  { key: 'unidad', label: 'Unidad' },
  { key: 'componente', label: 'Componente' },
  { key: 'proceso', label: 'Proceso' },
  { key: 'cantidad', label: 'Cantidad' },
  { key: 'beneficiarios', label: 'Benef.' },
  { key: 'fechaCompra', label: 'Fecha compra' },
  { key: 'fechaEntrega', label: 'Fecha entrega' },
  { key: 'llego', label: 'Llegó' },
  { key: 'estado', label: 'Estado' },
  { key: 'tanda', label: 'Tanda' },
];
const INSUMO_COLUMN_KEYS = INSUMO_COLUMNS.map((c) => c.key);

// Acepta tanto un link de Hoja de Google (con gid de pestaña) como un link
// de archivo de Drive -- un .xlsx subido tal cual no tiene "gid" de pestaña
// (el backend ubica su pestaña del cronograma por nombre en ese caso), así
// que gid queda vacío para ese caso.
function extractSheetIds(input: string): { spreadsheetId: string; gid: string } | null {
  const trimmed = input.trim();
  const sheetsMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetsMatch) {
    const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
    return { spreadsheetId: sheetsMatch[1], gid: gidMatch ? gidMatch[1] : '0' };
  }
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch) return { spreadsheetId: fileMatch[1], gid: '' };
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return { spreadsheetId: trimmed, gid: '0' };
  return null;
}

type Pista = {
  lineaProductiva: string;
  pista: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  cantidadTotal: number;
  cantidadEntregada: number;
  toneladasTotal: number | null;
  hectareas: number | null;
};
type Proyeccion = {
  fechaInicio: string | null;
  fechaFin: string | null;
  diasEntrega: number | null;
  beneficiariosPorDia: number | null;
  totalToneladasKit: number | null;
};
type SeguimientoRow = {
  id: number;
  subActividad: string;
  concepto: string;
  totalToneladas: number | null;
  isResumen: boolean;
  lineaProductiva: string | null;
  pistas: Pista[];
  proyeccion: Proyeccion | null;
};
type Kpi = { total: number; avance: number };
type SeguimientoData = {
  config: {
    seguimientoId: number;
    nombre: string;
    formato: string;
    spreadsheetId: string | null;
    cronogramaGid: string | null;
    lastImportAt: string | null;
    lastError: string | null;
    insumosColumnasVisibles: string[] | null;
    driveFolderUrl: string | null;
    informeId: number | null;
    vinculaTodosInformes: boolean;
  } | null;
  kpis: Record<string, Kpi>;
  rows: SeguimientoRow[];
};

// Un proyecto puede tener varias hojas con el mismo formato (ej. una por
// contrato/fase bajo un mismo proyecto) -- esto es el resumen liviano de
// cada una, para armar el selector sin traer los datos pesados de todas.
type SeguimientoSheetSummary = {
  seguimientoId: number;
  nombre: string;
  spreadsheetId: string | null;
  cronogramaGid: string | null;
  lastImportAt: string | null;
  lastError: string | null;
};

type LogEntry = { time: string; message: string; tone: 'info' | 'success' | 'error' };

// Paleta calcada del dashboard original (reference/Juan/appscript/Index.html).
const ACCENT = '#0f5c8c';
const ACCENT_LIGHT = '#e6f0f7';
const BORDER = '#e1e5ea';
const MUTED = '#6b7280';

const KPI_META: { key: string; label: string; description: string; icon: string; color: string; bg: string }[] = [
  { key: 'insumo', label: 'Entrega de Insumos', description: 'ya recibieron el insumo', icon: '📦', color: '#2563eb', bg: '#eff6ff' },
  { key: 'abono', label: 'Entrega de Abono', description: 'ya recibieron el abono', icon: '🌱', color: '#10b981', bg: '#ecfdf5' },
  { key: 'material_vegetal', label: 'Entrega de Material Vegetal', description: 'ya recibieron el material vegetal', icon: '🌿', color: '#d97706', bg: '#fffbeb' },
];

// Mismos colores que .tl-seg.tl-* en el original: compra (azul oscuro, texto blanco), entrega
// (azul claro), entrega de insumos real (verde claro); abono, material vegetal y la proyección
// comparten el mismo amarillo — ahí el original distingue por el texto de la fila, no por color.
const PISTA_META: Record<string, { label: string; color: string; darkText: boolean }> = {
  proveeduria_compra: { label: 'Compra', color: ACCENT, darkText: false },
  proveeduria_entrega: { label: 'Entrega', color: '#a9c9e8', darkText: true },
  entrega_insumos: { label: 'Entrega de Insumos', color: '#a3d9a5', darkText: true },
  entrega_abono: { label: 'Entrega Abono', color: '#f5d76e', darkText: true },
  entrega_material_vegetal: { label: 'Entrega Material Vegetal', color: '#f5d76e', darkText: true },
};
const PROYECCION_META = { label: 'Proyección Entrega de Insumos', color: '#f5d76e', darkText: true };

const FILTERS: { key: string; label: string; short: string }[] = [
  { key: 'proveeduria', label: 'Proveeduría', short: 'P' },
  { key: 'proyeccion', label: 'Proyección Entrega de Insumos', short: 'PR' },
  { key: 'entrega_insumos', label: 'Entrega de Insumos', short: 'EI' },
  { key: 'entrega_abono', label: 'Entrega Abono', short: 'AB' },
  { key: 'entrega_material_vegetal', label: 'Entrega Material Vegetal', short: 'MV' },
];
const FILTER_KEYS = FILTERS.map((f) => f.key);

// Filas de totales del cronograma que no son subactividades reales — no
// aportan nada a la vista de Seguimiento por línea productiva.
const HIDDEN_ROW_NAMES = new Set(['abono organico', 'riego']);

// Ancho fijo en px de cada día en la línea de tiempo — igual que DAY_W en el original, para que
// el "rayado" diagonal de cada tramo (una franja por día) se vea igual.
const DAY_W = 26;
const MESES_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayIndexOf(days: string[], iso: string): number {
  return days.indexOf(iso);
}

const MESES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function fmtShortDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${MESES_CORTO[Number(m) - 1]} ${y}`;
}

// El eje de días es COMPARTIDO por todas las tarjetas (igual que buildTimelineShared en el
// original): se calcula una sola vez, desde la fecha más temprana hasta la más tardía de TODO el
// proyecto, y cada fila solo posiciona sus propios tramos sobre ese mismo eje.
function buildSharedDays(rows: SeguimientoRow[]): string[] {
  const dates: string[] = [];
  rows.forEach((r) => {
    r.pistas.forEach((p) => {
      if (p.fechaInicio) dates.push(p.fechaInicio);
      if (p.fechaFin) dates.push(p.fechaFin);
    });
    if (r.proyeccion?.fechaInicio) dates.push(r.proyeccion.fechaInicio);
    if (r.proyeccion?.fechaFin) dates.push(r.proyeccion.fechaFin);
  });
  if (dates.length === 0) return [];
  const min = dates.reduce((a, b) => (a < b ? a : b));
  const max = dates.reduce((a, b) => (a > b ? a : b));
  const days: string[] = [];
  let cursor = min;
  // Tope de seguridad: no más de ~6 años de eje, por si algún dato viene corrupto.
  let guard = 0;
  while (cursor <= max && guard < 2200) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
    guard++;
  }
  return days;
}

function fmtTon(v: number | null): string {
  const n = Number(v);
  return v === null || !Number.isFinite(n) ? '' : `${n.toFixed(1)} t`;
}

export const SeguimientoCronograma: React.FC<{ projectId: string; canEdit: boolean; standalone?: boolean }> = ({
  projectId,
  canEdit,
  standalone = false,
}) => {
  const { user } = useAuth();
  const isAdmin = !!user?.isAdmin;
  const [data, setData] = useState<SeguimientoData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [isLogVisible, setIsLogVisible] = useState(true);
  const [isEditingConfig, setIsEditingConfig] = useState(false);
  const [sheetInput, setSheetInput] = useState('');
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [driveFolderInput, setDriveFolderInput] = useState('');
  const [isSavingDriveFolder, setIsSavingDriveFolder] = useState(false);
  const [assignReportId, setAssignReportId] = useState('');
  const [assignVincularTodos, setAssignVincularTodos] = useState(false);
  const [isAssigningReport, setIsAssigningReport] = useState(false);
  const [search, setSearch] = useState('');
  const [isColumnsPanelOpen, setIsColumnsPanelOpen] = useState(false);
  const [draftColumns, setDraftColumns] = useState<Set<string>>(new Set(INSUMO_COLUMN_KEYS));
  const [isSavingColumns, setIsSavingColumns] = useState(false);

  // Un proyecto puede tener varias hojas con el mismo formato (ej. San
  // Jacinto con una por contrato/fase) -- se listan primero (liviano) y se
  // elige cuál mostrar con un selector, antes de pedir los datos pesados de
  // ninguna en particular.
  const [sheets, setSheets] = useState<SeguimientoSheetSummary[] | null>(null);
  const [selectedSeguimientoId, setSelectedSeguimientoId] = useState<number | null>(null);
  const [isAddingSheet, setIsAddingSheet] = useState(false);
  const [newSheetLink, setNewSheetLink] = useState('');
  const [isCreatingSheet, setIsCreatingSheet] = useState(false);

  // El nombre de una hoja nueva ya no se escribe libre -- se elige de los
  // informes mensuales de este proyecto que ya están entregados (flujo
  // completado o estado "Enviado"), y esa hoja queda además como adjunto de
  // ESE informe en cuanto se le vincula un archivo de Google Sheets/Excel.
  const [deliveredReports, setDeliveredReports] = useState<{ id: string; month: string; year: number; typeName: string }[] | null>(null);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [vincularTodos, setVincularTodos] = useState(false);

  // Lista de pestañas del archivo vinculado (Google Sheets o Excel), para
  // que el usuario elija a mano cuál es la del cronograma en vez de
  // depender de que se llame literalmente "Cronograma" (ej. "GANTT Fisico").
  const [sheetTabs, setSheetTabs] = useState<{ id: string; name: string }[] | null>(null);
  const [isLoadingTabs, setIsLoadingTabs] = useState(false);
  const [isSavingTab, setIsSavingTab] = useState(false);

  const pushLog = (message: string, tone: LogEntry['tone']) => {
    const time = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setLog((prev) => [{ time, message, tone }, ...prev].slice(0, 14));
  };

  const loadSheets = async (preferSeguimientoId?: number) => {
    try {
      const res = await fetch(`/api/projects?seguimiento=listaHojas&projectId=${encodeURIComponent(projectId)}`);
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible cargar las hojas de seguimiento.');
      const list: SeguimientoSheetSummary[] = payload.data || [];
      setSheets(list);
      const preferred = preferSeguimientoId && list.some((s) => s.seguimientoId === preferSeguimientoId)
        ? preferSeguimientoId
        : list[0]?.seguimientoId ?? null;
      setSelectedSeguimientoId(preferred);
      if (!preferred) {
        setData(null);
        setIsLoading(false);
      }
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible cargar las hojas de seguimiento.', 'error');
      setIsLoading(false);
    }
  };

  const fetchData = async (seguimientoId: number) => {
    try {
      const res = await fetch(`/api/projects?seguimiento=cronograma&seguimientoId=${seguimientoId}`);
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible cargar el seguimiento.');
      setData(payload.data);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible cargar el seguimiento.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    setIsLoading(true);
    setData(null);
    setSheets(null);
    setSelectedSeguimientoId(null);
    void loadSheets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    setDeliveredReports(null);
    setSelectedReportId('');
    fetch(`/api/reports?projectId=${encodeURIComponent(projectId)}`)
      .then((res) => res.json())
      .then((payload) => {
        const reports: any[] = payload.data || [];
        const delivered = reports
          .filter((r) => r.isWorkflowCompleted || r.status === 'Enviado')
          .map((r) => ({ id: r.id as string, month: r.month as string, year: r.year as number, typeName: r.typeName as string }));
        setDeliveredReports(delivered);
      })
      .catch(() => setDeliveredReports([]));
  }, [projectId]);

  // Mantiene el selector de "Informe vinculado" del panel "Cambiar hoja" en
  // sincronía con lo que de verdad tiene guardado la hoja activa -- se
  // recalcula cada vez que cambian los datos (incluido justo después de
  // guardar una asignación nueva).
  useEffect(() => {
    setAssignReportId(data?.config?.informeId ? String(data.config.informeId) : '');
    setAssignVincularTodos(Boolean(data?.config?.vinculaTodosInformes));
  }, [data?.config?.informeId, data?.config?.vinculaTodosInformes]);

  useEffect(() => {
    if (selectedSeguimientoId == null) return;
    setIsLoading(true);
    setSheetTabs(null);
    void fetchData(selectedSeguimientoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSeguimientoId]);

  const loadSheetTabs = async (seguimientoId: number) => {
    setIsLoadingTabs(true);
    try {
      const res = await fetch(`/api/projects?seguimiento=listaPestanas&seguimientoId=${seguimientoId}`);
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible listar las pestañas del archivo.');
      setSheetTabs(payload.data || []);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible listar las pestañas del archivo.', 'error');
    } finally {
      setIsLoadingTabs(false);
    }
  };

  const handleSelectTab = async (tabId: string) => {
    if (!selectedSeguimientoId || !data?.config?.spreadsheetId) return;
    setIsSavingTab(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'seguimientoConfig', seguimientoId: selectedSeguimientoId, spreadsheetId: data.config.spreadsheetId, cronogramaGid: tabId }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible seleccionar la pestaña.');
      const tabName = sheetTabs?.find((t) => t.id === tabId)?.name ?? tabId;
      pushLog(`Pestaña del cronograma: "${tabName}". Usa "Importar" para traer los datos de ahí.`, 'success');
      await fetchData(selectedSeguimientoId);
      await loadSheets(selectedSeguimientoId);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible seleccionar la pestaña.', 'error');
    } finally {
      setIsSavingTab(false);
    }
  };

  const handleImport = async () => {
    if (!selectedSeguimientoId) return;
    setIsImporting(true);
    setIsLogVisible(true);
    pushLog('Leyendo la hoja de cálculo conectada (Cronograma, Insumos, Abono, Material Vegetal, Beneficiarios...)...', 'info');
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'importCronograma', seguimientoId: selectedSeguimientoId }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible importar el seguimiento.');
      if (payload.data.formato === 'gantt_mensual') {
        pushLog(
          `Importado: ${payload.data.rowsImported} subactividad(es)${payload.data.tieneFinanciero ? ' (Físico + Financiero)' : ' (solo Físico -- no se encontró una pestaña "GANTT FINANCIERO")'}.`,
          'success',
        );
      } else {
        pushLog(`Importado: ${payload.data.rowsImported} fila(s), ${payload.data.lineasDetectadas} línea(s) productiva(s).`, 'success');
        const d = payload.data.detalle;
        if (d) {
          pushLog(`Referencia SubActividad-Linea: ${d.referenciaSubActividadLinea.filasLeidas} fila(s) → ${d.referenciaSubActividadLinea.lineasMapeadas} línea(s) mapeada(s).`, d.referenciaSubActividadLinea.lineasMapeadas === 0 ? 'error' : 'info');
          pushLog(`Insumos Detalle: ${d.insumosDetalle.filasLeidas} fila(s) → ${d.insumosDetalle.lineasConDatos} línea(s) con datos.`, 'info');
          pushLog(`Abono: ${d.abono.filasLeidas} fila(s) → ${d.abono.lineasConDatos} línea(s) con datos.`, 'info');
          pushLog(`Material Vegetal: ${d.materialVegetal.filasLeidas} fila(s) → ${d.materialVegetal.lineasConDatos} línea(s) con datos.`, 'info');
          pushLog(`Entrega Insumos: ${d.entregaInsumos.filasLeidas} fila(s) → ${d.entregaInsumos.lineasConDatos} línea(s) con datos.`, 'info');
          pushLog(`Entrega Estimada Manual: ${d.entregaEstimadaManual.filasLeidas} fila(s) → ${d.entregaEstimadaManual.subActividadesConDatos} sub actividad(es).`, 'info');
          pushLog(`Beneficiarios: ${d.beneficiarios.filasLeidas} fila(s).`, 'info');
        }
      }
      await fetchData(selectedSeguimientoId);
      await loadSheets(selectedSeguimientoId);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible importar el seguimiento.', 'error');
    } finally {
      setIsImporting(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!selectedSeguimientoId) return;
    const ids = extractSheetIds(sheetInput);
    if (!ids) {
      pushLog('Pega el link completo de la hoja de cálculo (o solo su ID).', 'error');
      return;
    }
    setIsSavingConfig(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'seguimientoConfig', seguimientoId: selectedSeguimientoId, spreadsheetId: ids.spreadsheetId, cronogramaGid: ids.gid || null }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar la hoja de cálculo.');
      pushLog(`Hoja de cálculo configurada${payload.data?.attached ? ' y adjuntada al informe de ese mes' : ''}.`, 'success');
      setIsEditingConfig(true);
      setSheetInput('');
      await fetchData(selectedSeguimientoId);
      await loadSheets(selectedSeguimientoId);
      await loadSheetTabs(selectedSeguimientoId);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible guardar la hoja de cálculo.', 'error');
    } finally {
      setIsSavingConfig(false);
    }
  };

  // Asigna (o corrige) el informe de la hoja activa -- para las que se
  // crearon antes de que esto existiera, si se eligió el mes equivocado, o
  // para pasarla a "vincular a TODOS los informes" (incluidos los que se
  // entreguen después). Si la hoja ya tiene un archivo vinculado, el
  // backend lo adjunta de una vez según el modo elegido.
  const handleAssignReport = async () => {
    if (!selectedSeguimientoId || (!assignVincularTodos && !assignReportId)) return;
    setIsAssigningReport(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'seguimientoAsignarInforme', seguimientoId: selectedSeguimientoId,
          vincularTodos: assignVincularTodos, informeId: assignVincularTodos ? undefined : Number(assignReportId),
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible asignar el informe.');
      const attachedCount = payload.data?.attachedCount ?? (payload.data?.attached ? 1 : 0);
      pushLog(`Hoja asignada${attachedCount > 0 ? ` y adjuntada a ${attachedCount} informe(s)` : ''}.`, 'success');
      await fetchData(selectedSeguimientoId);
      await loadSheets(selectedSeguimientoId);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible asignar el informe.', 'error');
    } finally {
      setIsAssigningReport(false);
    }
  };

  const handleSaveDriveFolder = async () => {
    if (!selectedSeguimientoId) return;
    const url = driveFolderInput.trim();
    if (!url) {
      pushLog('Pega el link de la carpeta de Drive.', 'error');
      return;
    }
    setIsSavingDriveFolder(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'seguimientoDriveFolder', seguimientoId: selectedSeguimientoId, driveFolderUrl: url }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar la carpeta de Drive.');
      pushLog('Carpeta de Drive vinculada.', 'success');
      setDriveFolderInput('');
      await fetchData(selectedSeguimientoId);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible guardar la carpeta de Drive.', 'error');
    } finally {
      setIsSavingDriveFolder(false);
    }
  };

  // Crea una hoja NUEVA bajo este proyecto (la primera, o una adicional del
  // mismo formato -- ej. otro contrato/fase de San Jacinto). El link de
  // Google Sheets es opcional acá: se puede crear solo con el informe (o
  // "todos") seleccionado y vincular la hoja de cálculo después con
  // "Cambiar hoja". El nombre sale del informe elegido (ej. "Agosto 2026"),
  // o es genérico en modo "todos" -- nunca se escribe a mano. En cuanto haya
  // un link, esa hoja queda como adjunto del/los informe(s) correspondientes
  // (lo hace el backend al guardar spreadsheet_id).
  const handleCreateSheet = async () => {
    const selectedReport = deliveredReports?.find((r) => r.id === selectedReportId);
    if (!vincularTodos && !selectedReport) {
      pushLog('Selecciona el informe mensual ya entregado al que corresponde esta hoja, o marca "vincular a todos".', 'error');
      return;
    }
    const nombre = vincularTodos ? 'Cronograma del proyecto' : `${selectedReport!.month} ${selectedReport!.year}`;
    const ids = newSheetLink.trim() ? extractSheetIds(newSheetLink) : null;
    if (newSheetLink.trim() && !ids) {
      pushLog('Pega el link completo de la hoja de cálculo (o solo su ID), o déjalo en blanco para vincularla después.', 'error');
      return;
    }
    setIsCreatingSheet(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'seguimientoCreateSheet', projectId: Number(projectId), nombre,
          spreadsheetId: ids?.spreadsheetId, cronogramaGid: ids?.gid,
          vincularTodos, informeId: vincularTodos ? undefined : Number(selectedReportId),
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible crear la hoja.');
      const attachedCount = payload.data?.attachedCount ?? 0;
      pushLog(`Hoja "${nombre}" creada${attachedCount > 0 ? ` y adjuntada a ${attachedCount} informe(s)` : ''}.`, 'success');
      setIsAddingSheet(false);
      setSelectedReportId('');
      setVincularTodos(false);
      setNewSheetLink('');
      await loadSheets(payload.data.seguimientoId);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible crear la hoja.', 'error');
    } finally {
      setIsCreatingSheet(false);
    }
  };

  const handleOpenColumnsPanel = () => {
    const visible = data?.config?.insumosColumnasVisibles;
    setDraftColumns(new Set(visible && visible.length > 0 ? visible : INSUMO_COLUMN_KEYS));
    setIsColumnsPanelOpen(true);
  };

  const toggleDraftColumn = (key: string) => {
    setDraftColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSaveColumns = async () => {
    if (!selectedSeguimientoId) return;
    setIsSavingColumns(true);
    try {
      const columnas = draftColumns.size === INSUMO_COLUMN_KEYS.length ? null : INSUMO_COLUMN_KEYS.filter((k) => draftColumns.has(k));
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'seguimientoInsumosColumnas', seguimientoId: selectedSeguimientoId, columnas }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar las columnas.');
      setData((prev) => (prev && prev.config ? { ...prev, config: { ...prev.config, insumosColumnasVisibles: columnas } } : prev));
      setIsColumnsPanelOpen(false);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : 'No fue posible guardar las columnas.', 'error');
    } finally {
      setIsSavingColumns(false);
    }
  };

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const withoutHidden = data.rows.filter(
      (r) => !HIDDEN_ROW_NAMES.has(r.concepto.trim().toLowerCase()) && !HIDDEN_ROW_NAMES.has(r.subActividad.trim().toLowerCase()),
    );
    const q = search.trim().toLowerCase();
    if (!q) return withoutHidden;
    return withoutHidden.filter((r) => r.subActividad.toLowerCase().includes(q) || r.concepto.toLowerCase().includes(q));
  }, [data, search]);

  const sharedDays = useMemo(() => (data ? buildSharedDays(data.rows) : []), [data]);

  if (isLoading && sheets === null) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
        Cargando seguimiento...
      </div>
    );
  }

  // Campo compartido entre los formularios de creación de hoja y el panel
  // de asignación: el nombre/vínculo de una hoja ya no se escribe libre, se
  // elige de los informes mensuales de este proyecto que ya están
  // entregados -- o se marca "vincular a todos" para que quede adjunta a
  // cada informe entregado, incluidos los que se entreguen después.
  const renderReportAssignmentField = (
    idPrefix: string,
    reportId: string,
    onReportIdChange: (v: string) => void,
    vinculaTodos: boolean,
    onVinculaTodosChange: (v: boolean) => void,
  ) => (
    <div className="min-w-56">
      <label htmlFor={`${idPrefix}-report`} className="block text-[11px] font-semibold text-slate-700 mb-1">
        Informe mensual ya entregado
      </label>
      <ListaDesplegable
        id={`${idPrefix}-report`}
        label="Informe mensual ya entregado"
        value={reportId}
        onChange={onReportIdChange}
        disabled={vinculaTodos}
        opciones={[
          { value: '', label: deliveredReports === null ? 'Cargando informes...' : 'Selecciona un informe entregado...' },
          ...(deliveredReports ?? []).map((r) => ({ value: r.id, label: `${r.month} ${r.year} · ${r.typeName}` })),
        ]}
        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600 bg-white disabled:bg-slate-100 disabled:text-slate-400"
      />
      {deliveredReports && deliveredReports.length === 0 && !vinculaTodos && (
        <p className="mt-1 text-[10.5px] text-rose-600">
          Este proyecto todavía no tiene informes entregados -- entrega uno primero en Informes.
        </p>
      )}
      <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
        <input
          type="checkbox"
          checked={vinculaTodos}
          onChange={(e) => onVinculaTodosChange(e.target.checked)}
          className="rounded"
          style={{ accentColor: ACCENT }}
        />
        Vincular a TODOS los informes de este proyecto (incluidos los que se entreguen después)
      </label>
    </div>
  );

  // Selector de hojas -- se muestra siempre que haya al menos una, aunque
  // sea una sola (así "+ Agregar hoja" queda a la vista para cuando haga
  // falta una segunda, ej. otro contrato/fase del mismo proyecto).
  const sheetSelector = sheets && sheets.length > 0 && (
    <div className="no-print flex flex-wrap items-center gap-1.5 px-4 pt-3">
      {sheets.map((s) => (
        <button
          key={s.seguimientoId}
          type="button"
          onClick={() => setSelectedSeguimientoId(s.seguimientoId)}
          className="rounded-full px-3 py-1 text-xs font-bold border transition"
          style={
            s.seguimientoId === selectedSeguimientoId
              ? { borderColor: ACCENT, color: '#fff', background: ACCENT }
              : { borderColor: BORDER, color: '#4b5563', background: '#fff' }
          }
        >
          {s.nombre}
          {s.lastError && <AlertTriangle className="inline-block h-3 w-3 ml-1 -mt-0.5 text-rose-300" />}
        </button>
      ))}
      {canEdit && (
        <button
          type="button"
          onClick={() => { setIsAddingSheet((v) => !v); setSelectedReportId(''); setVincularTodos(false); setNewSheetLink(''); }}
          className="rounded-full px-3 py-1 text-xs font-bold border border-dashed"
          style={{ borderColor: BORDER, color: ACCENT }}
        >
          + Agregar hoja
        </button>
      )}
    </div>
  );

  const addSheetForm = canEdit && isAddingSheet && (
    <div className="no-print mx-4 mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 border border-slate-100 p-3">
      {renderReportAssignmentField('seguimiento-new-sheet', selectedReportId, setSelectedReportId, vincularTodos, setVincularTodos)}
      <div className="flex-1 min-w-64">
        <label htmlFor="seguimiento-new-sheet-link" className="block text-[11px] font-semibold text-slate-700 mb-1">Link de Google Sheets o Excel (opcional, se puede vincular después)</label>
        <input
          id="seguimiento-new-sheet-link"
          type="text"
          value={newSheetLink}
          onChange={(e) => setNewSheetLink(e.target.value)}
          placeholder="Link de Google Sheets o de un .xlsx en Drive"
          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600"
        />
      </div>
      <button
        type="button"
        onClick={handleCreateSheet}
        disabled={isCreatingSheet || (!vincularTodos && !selectedReportId)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
      >
        <Save className="h-3.5 w-3.5" />
        {isCreatingSheet ? 'Creando...' : 'Crear hoja'}
      </button>
    </div>
  );

  // Sin ninguna hoja todavía: dentro del Detalle de Proyecto no molestamos a quien no es admin con
  // nada; en la página dedicada de Seguimiento sí decimos algo, para no dejarla en blanco.
  if (!sheets || sheets.length === 0) {
    if (!canEdit) {
      if (!standalone) return null;
      return (
        <div className="py-10 text-center text-xs text-slate-400 border-2 border-dashed border-slate-200 rounded-xl">
          Este proyecto no tiene un cronograma de Seguimiento configurado todavía.
        </div>
      );
    }
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg shrink-0" style={{ background: ACCENT_LIGHT, color: ACCENT }}>
            <CalendarRange className="h-4.5 w-4.5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Cronograma de Entregas · Consolidado de Insumos</h3>
            <p className="text-[11px] text-slate-500">Este proyecto no tiene ninguna hoja de seguimiento todavía. Puedes agregar varias (ej. una por contrato o fase) con el mismo formato.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {renderReportAssignmentField('seguimiento-sheet-new', selectedReportId, setSelectedReportId, vincularTodos, setVincularTodos)}
          <div className="flex-1 min-w-64">
            <label htmlFor="seguimiento-sheet-link-new" className="block text-[11px] font-semibold text-slate-700 mb-1">
              Link de Google Sheets o Excel (pestaña del cronograma)
            </label>
            <input
              id="seguimiento-sheet-link-new"
              type="text"
              value={newSheetLink}
              onChange={(e) => setNewSheetLink(e.target.value)}
              placeholder="Link de Google Sheets o de un .xlsx en Drive"
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600"
            />
          </div>
          <button
            type="button"
            onClick={handleCreateSheet}
            disabled={isCreatingSheet || !newSheetLink.trim() || (!vincularTodos && !selectedReportId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {isCreatingSheet ? 'Guardando...' : 'Vincular hoja'}
          </button>
        </div>
        {log.length > 0 && (
          <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 space-y-1 font-mono text-[10.5px]">
            {log.map((entry, idx) => (
              <p key={idx} className={entry.tone === 'error' ? 'text-rose-600' : entry.tone === 'success' ? 'text-emerald-700' : 'text-slate-500'}>
                {entry.message}
              </p>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Hay al menos una hoja, pero la seleccionada todavía está cargando sus
  // datos (o el sondeo de la lista de hojas aún no terminó).
  if (!data) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {sheetSelector}
        {addSheetForm}
        <div className="p-6 text-center text-xs text-slate-400">Cargando seguimiento...</div>
      </div>
    );
  }

  // La hoja seleccionada existe pero todavía no tiene una hoja de cálculo
  // de Google Sheets vinculada -- se pide el link antes de mostrar el resto.
  if (!data.config?.spreadsheetId) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {sheetSelector}
        {addSheetForm}
        {canEdit ? (
          <div className="p-4 space-y-3">
            <p className="text-[11px] text-slate-500">La hoja "{data.config?.nombre}" todavía no tiene una hoja de cálculo vinculada.</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-64">
                <label htmlFor="seguimiento-sheet-link-link" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Link de Google Sheets o Excel (pestaña del cronograma)
                </label>
                <input
                  id="seguimiento-sheet-link-link"
                  type="text"
                  value={sheetInput}
                  onChange={(e) => setSheetInput(e.target.value)}
                  placeholder="Link de Google Sheets o de un .xlsx en Drive"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600"
                />
              </div>
              <button
                type="button"
                onClick={handleSaveConfig}
                disabled={isSavingConfig || !sheetInput.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {isSavingConfig ? 'Guardando...' : 'Vincular hoja'}
              </button>
            </div>
            {log.length > 0 && (
              <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 space-y-1 font-mono text-[10.5px]">
                {log.map((entry, idx) => (
                  <p key={idx} className={entry.tone === 'error' ? 'text-rose-600' : entry.tone === 'success' ? 'text-emerald-700' : 'text-slate-500'}>
                    {entry.message}
                  </p>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="py-10 text-center text-xs text-slate-400">La hoja "{data.config?.nombre}" todavía no tiene una hoja de cálculo vinculada.</p>
        )}
      </div>
    );
  }

  const hasData = data.rows.length > 0;

  return (
    <div id="project-seguimiento-cronograma" className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      {sheetSelector}
      {addSheetForm}
      <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg shrink-0" style={{ background: ACCENT_LIGHT, color: ACCENT }}>
            <CalendarRange className="h-4.5 w-4.5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Cronograma de Entregas · Consolidado de Insumos</h3>
            <p className="text-[11px] text-slate-500">
              {data.config.lastImportAt
                ? `Última importación: ${new Date(data.config.lastImportAt).toLocaleString('es-CO')}`
                : 'Aún no se ha importado.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {data.config.driveFolderUrl && (
            <a
              href={data.config.driveFolderUrl}
              target="_blank"
              rel="noreferrer"
              className="no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Carpeta de Drive
            </a>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir
          </button>
          {canEdit && (
            <>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleOpenColumnsPanel}
                  className="no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg"
                >
                  <Columns3 className="h-3.5 w-3.5" />
                  Columnas de insumos
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsEditingConfig((v) => !v)}
                className="no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg"
              >
                <Settings className="h-3.5 w-3.5" />
                Cambiar hoja
              </button>
              <button
                type="button"
                onClick={handleImport}
                disabled={isImporting}
                className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white rounded-lg disabled:opacity-50"
                style={{ background: ACCENT }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isImporting ? 'animate-spin' : ''}`} />
                {isImporting ? 'Importando...' : 'Importar'}
              </button>
            </>
          )}
        </div>
      </div>

      {canEdit && isEditingConfig && (
        <div className="no-print mx-4 mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 border border-slate-100 p-3">
          <div className="flex-1 min-w-64">
            <label htmlFor="seguimiento-sheet-link-edit" className="block text-[11px] font-semibold text-slate-700 mb-1">
              Nuevo link de Google Sheets o Excel (pestaña del cronograma)
            </label>
            <input
              id="seguimiento-sheet-link-edit"
              type="text"
              value={sheetInput}
              onChange={(e) => setSheetInput(e.target.value)}
              placeholder="Link de Google Sheets o de un .xlsx en Drive"
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600"
            />
            <p className="mt-1 text-[10.5px] text-slate-500 font-mono">
              Actual: {data.config.spreadsheetId ?? '(sin hoja vinculada)'} · gid {data.config.cronogramaGid ?? '-'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSaveConfig}
            disabled={isSavingConfig || !sheetInput.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {isSavingConfig ? 'Guardando...' : 'Guardar'}
          </button>

          {data.config.spreadsheetId && (
            <div className="w-full pt-2 mt-1 border-t border-slate-200">
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[11px] font-semibold text-slate-700">Pestaña del cronograma</p>
                <button
                  type="button"
                  onClick={() => selectedSeguimientoId && void loadSheetTabs(selectedSeguimientoId)}
                  disabled={isLoadingTabs}
                  className="text-[10.5px] font-semibold text-slate-500 hover:text-slate-700 disabled:opacity-50"
                >
                  {isLoadingTabs ? 'Buscando...' : sheetTabs ? 'Actualizar' : 'Ver pestañas'}
                </button>
              </div>
              {sheetTabs === null ? (
                <p className="text-[11px] text-slate-400">
                  {isLoadingTabs ? 'Buscando pestañas...' : 'Muestra las pestañas del archivo para elegir cuál es el cronograma (ej. "GANTT Fisico").'}
                </p>
              ) : sheetTabs.length === 0 ? (
                <p className="text-[11px] text-slate-400">El archivo no tiene pestañas.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {sheetTabs.map((tab) => {
                    const isSelected = data.config?.cronogramaGid === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => handleSelectTab(tab.id)}
                        disabled={isSavingTab || isSelected}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-full border disabled:cursor-default"
                        style={isSelected
                          ? { background: ACCENT, color: '#fff', borderColor: ACCENT }
                          : { color: '#475569', borderColor: BORDER }}
                      >
                        {tab.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="w-full flex flex-wrap items-end gap-2 pt-2 mt-1 border-t border-slate-200">
            {renderReportAssignmentField('seguimiento-assign', assignReportId, setAssignReportId, assignVincularTodos, setAssignVincularTodos)}
            <div className="flex-1 min-w-64">
              <p className="text-[10.5px] text-slate-500">
                {data.config.vinculaTodosInformes
                  ? 'Actual: vinculada a TODOS los informes de este proyecto.'
                  : data.config.informeId
                  ? `Actual: ${deliveredReports?.find((r) => r.id === String(data.config?.informeId))?.month ?? 'informe'} ${
                      deliveredReports?.find((r) => r.id === String(data.config?.informeId))?.year ?? ''
                    }`
                  : 'Esta hoja todavía no está asignada a ningún informe.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleAssignReport}
              disabled={
                isAssigningReport ||
                (!assignVincularTodos && !assignReportId) ||
                (assignVincularTodos === Boolean(data.config.vinculaTodosInformes) &&
                  assignReportId === String(data.config.informeId ?? ''))
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {isAssigningReport ? 'Guardando...' : 'Asignar'}
            </button>
          </div>

          <div className="w-full flex flex-wrap items-end gap-2 pt-2 mt-1 border-t border-slate-200">
            <div className="flex-1 min-w-64">
              <label htmlFor="seguimiento-drive-folder-edit" className="block text-[11px] font-semibold text-slate-700 mb-1">
                Link de carpeta de Drive
              </label>
              <input
                id="seguimiento-drive-folder-edit"
                type="text"
                value={driveFolderInput}
                onChange={(e) => setDriveFolderInput(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600"
              />
              <p className="mt-1 text-[10.5px] text-slate-500 font-mono">
                Actual: {data.config.driveFolderUrl ?? '(sin carpeta vinculada)'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSaveDriveFolder}
              disabled={isSavingDriveFolder || !driveFolderInput.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              {isSavingDriveFolder ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        </div>
      )}

      {isAdmin && isColumnsPanelOpen && (
        <div className="no-print mx-4 mt-3 rounded-lg bg-slate-50 border border-slate-100 p-3">
          <p className="text-[11px] font-semibold text-slate-700 mb-2">Columnas visibles en "Ver insumos"</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5">
            {INSUMO_COLUMNS.map((col) => (
              <label key={col.key} className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftColumns.has(col.key)}
                  onChange={() => toggleDraftColumn(col.key)}
                  className="rounded"
                  style={{ accentColor: ACCENT }}
                />
                {col.label}
              </label>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveColumns}
              disabled={isSavingColumns || draftColumns.size === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {isSavingColumns ? 'Guardando...' : 'Guardar'}
            </button>
            <button
              type="button"
              onClick={() => setIsColumnsPanelOpen(false)}
              className="px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-slate-700"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {data.config.lastError && (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-100 px-3 py-2 text-xs text-rose-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{data.config.lastError}</span>
        </div>
      )}

      {canEdit && log.length > 0 && (
        <div className="no-print mx-4 mt-3">
          <button
            type="button"
            onClick={() => setIsLogVisible((v) => !v)}
            className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-500 hover:text-slate-700"
          >
            {isLogVisible ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            {isLogVisible ? 'Ocultar registro de importación' : `Ver registro de importación (${log.length})`}
          </button>
          {isLogVisible && (
            <div className="mt-1.5 rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 space-y-1 font-mono text-[10.5px] max-h-56 overflow-y-auto">
              {log.map((entry, idx) => (
                <p key={idx} className={entry.tone === 'error' ? 'text-rose-600' : entry.tone === 'success' ? 'text-emerald-700' : 'text-slate-500'}>
                  <span className="text-slate-400">[{entry.time}]</span> {entry.message}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {data.config.formato === 'gantt_mensual' ? (
        <SeguimientoGanttMensual seguimientoId={data.config.seguimientoId} lastImportAt={data.config.lastImportAt} />
      ) : !hasData ? (
        <div className="p-4">
          <div className="py-8 text-center text-xs text-slate-400 border-2 border-dashed border-slate-200 rounded-xl">
            Sin datos importados todavía. {canEdit ? 'Usa "Importar" para traer el seguimiento.' : ''}
          </div>
        </div>
      ) : (
        <>
          {/* Tarjetas de avance por línea de entrega -- llevan el conteo real
              de beneficiarios por delante (lo concreto) y el % como dato de
              apoyo, no al revés; antes el % solo decía "Porcentaje de avance
              general" sin aclarar de qué, y el conteo de beneficiarios
              quedaba escondido abajo repitiendo el mismo número. */}
          <div className="seg-kpi-grid p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {KPI_META.map((meta) => {
              const kpi = data.kpis[meta.key];
              const kpiTotal = Number(kpi?.total);
              const kpiAvance = Number(kpi?.avance);
              if (!kpi || !Number.isFinite(kpiTotal) || kpiTotal === 0) return null;
              const pct = Math.round((kpiAvance / kpiTotal) * 1000) / 10;
              const pendientes = Math.max(kpi.total - kpi.avance, 0);
              return (
                <div key={meta.key} className="rounded-xl p-4" style={{ borderTop: `4px solid ${meta.color}`, boxShadow: '0 1px 2px rgba(15,23,42,0.06)' }}>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: MUTED }}>{meta.label}</span>
                    <span className="rounded-lg px-2 py-1 text-sm leading-none" style={{ background: meta.bg, color: meta.color }}>{meta.icon}</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <p className="text-[26px] font-extrabold text-slate-800 leading-none">{kpi.avance}</p>
                    <p className="text-[13px] font-semibold leading-none" style={{ color: MUTED }}>de {kpi.total} beneficiarios</p>
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: MUTED }}>{meta.description}</p>
                  <div className="mt-3.5">
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="font-bold" style={{ color: meta.color }}>{pct.toFixed(1)}% de avance</span>
                      <span style={{ color: '#4b5563' }}>{pendientes} pendiente{pendientes === 1 ? '' : 's'}</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${Math.min(pct, 100)}%`, background: meta.color }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Búsqueda */}
          <div className="no-print px-4 pb-3 flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
            <div className="relative w-full sm:w-56">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por sub actividad o concepto..."
                className="w-full pl-7 pr-2 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div className="seg-rows-list p-4 pt-0 space-y-2.5">
            {filteredRows.map((row) => (
              <SeguimientoRowCard
                key={row.id}
                row={row}
                days={sharedDays}
                seguimientoId={data.config!.seguimientoId}
                visibleInsumoColumns={data.config?.insumosColumnasVisibles && data.config.insumosColumnasVisibles.length > 0 ? data.config.insumosColumnasVisibles : INSUMO_COLUMN_KEYS}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
};

type Segment = { start: string; end: string; segLabel: string; color: string; darkText: boolean };
type Track = { key: string; label: string; segments: Segment[]; badge: string };

type InsumoDetalle = {
  insumo: string;
  unidad: string;
  componente: string;
  proceso: string;
  cantidad: number | null;
  beneficiarios: number | null;
  fechaCompra: string | null;
  fechaEntrega: string | null;
  notaEntrega: string;
  llego: string;
  estado: string;
  tanda: string;
};

const SeguimientoRowCard: React.FC<{ row: SeguimientoRow; days: string[]; seguimientoId: number; visibleInsumoColumns: string[] }> = ({ row, days, seguimientoId, visibleInsumoColumns }) => {
  const [activeFilters, setActiveFilters] = useState<Set<string>>(new Set(FILTER_KEYS));
  const toggleFilter = (key: string) => {
    setActiveFilters((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const [isInsumosOpen, setIsInsumosOpen] = useState(false);
  const [isLoadingInsumos, setIsLoadingInsumos] = useState(false);
  const [insumos, setInsumos] = useState<InsumoDetalle[] | null>(null);
  const [insumosError, setInsumosError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const [monthLabel, setMonthLabel] = useState('');
  const [hoverTip, setHoverTip] = useState<{ x: number; y: number; title: string; range: string; extra: string } | null>(null);

  const tracks: Track[] = [];

  const insumosCount = row.pistas.find((p) => p.pista === 'proveeduria_entrega')?.cantidadTotal
    ?? row.pistas.find((p) => p.pista === 'proveeduria_compra')?.cantidadTotal
    ?? 0;

  const handleToggleInsumos = async () => {
    const next = !isInsumosOpen;
    setIsInsumosOpen(next);
    if (next && insumos === null && row.lineaProductiva) {
      setIsLoadingInsumos(true);
      setInsumosError('');
      try {
        const res = await fetch(`/api/projects?seguimiento=insumos&seguimientoId=${seguimientoId}&linea=${encodeURIComponent(row.lineaProductiva)}`);
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.errors?.[0] || 'No fue posible cargar los insumos.');
        setInsumos(payload.data);
      } catch (err) {
        setInsumosError(err instanceof Error ? err.message : 'No fue posible cargar los insumos.');
      } finally {
        setIsLoadingInsumos(false);
      }
    }
  };

  // Las 5 pistas siempre se listan (aunque no haya datos), para que todas
  // las tarjetas tengan la misma estructura; el chip de arriba solo
  // controla si esa pista se dibuja o no.
  if (activeFilters.has('proveeduria')) {
    const compra = row.pistas.find((p) => p.pista === 'proveeduria_compra');
    const entrega = row.pistas.find((p) => p.pista === 'proveeduria_entrega');
    const segments: Segment[] = [];
    if (compra?.fechaInicio && compra.fechaFin) {
      segments.push({ start: compra.fechaInicio, end: compra.fechaFin, segLabel: 'Compra', color: PISTA_META.proveeduria_compra.color, darkText: false });
    }
    if (entrega?.fechaInicio && entrega.fechaFin) {
      segments.push({ start: entrega.fechaInicio, end: entrega.fechaFin, segLabel: 'Entrega', color: PISTA_META.proveeduria_entrega.color, darkText: true });
    }
    const total = entrega?.cantidadTotal ?? compra?.cantidadTotal ?? null;
    const entregado = entrega?.cantidadEntregada ?? compra?.cantidadEntregada ?? null;
    tracks.push({ key: 'proveeduria', label: 'Proveeduría', segments, badge: total !== null ? `${total}/${entregado} insumos` : 'Sin datos' });
  }

  if (activeFilters.has('proyeccion')) {
    const p = row.proyeccion;
    const segments: Segment[] =
      p?.fechaInicio && p.fechaFin
        ? [{ start: p.fechaInicio, end: p.fechaFin, segLabel: 'Entrega insumos', color: PROYECCION_META.color, darkText: PROYECCION_META.darkText }]
        : [];
    tracks.push({
      key: 'proyeccion',
      label: PROYECCION_META.label,
      segments,
      badge: p?.beneficiariosPorDia ? `${Math.round(p.beneficiariosPorDia * 10) / 10} benef./día` : 'Sin datos',
    });
  }

  const SEG_LABELS: Record<string, string> = {
    entrega_insumos: 'Entrega insumos programada',
    entrega_abono: 'Abono programado',
    entrega_material_vegetal: 'Material Vegetal programado',
  };
  (['entrega_insumos', 'entrega_abono', 'entrega_material_vegetal'] as const).forEach((key) => {
    if (!activeFilters.has(key)) return;
    const pista = row.pistas.find((p) => p.pista === key);
    const meta = PISTA_META[key];
    const segments: Segment[] =
      pista?.fechaInicio && pista.fechaFin
        ? [{ start: pista.fechaInicio, end: pista.fechaFin, segLabel: SEG_LABELS[key], color: meta.color, darkText: meta.darkText }]
        : [];
    let badge = 'Sin datos';
    if (pista) {
      const badgeParts: string[] = [];
      const toneladas = Number(pista.toneladasTotal);
      if (pista.toneladasTotal !== null && Number.isFinite(toneladas)) badgeParts.push(`${toneladas.toFixed(1)}t`);
      badgeParts.push(`${pista.cantidadEntregada}/${pista.cantidadTotal}`);
      badge = badgeParts.join(' · ');
    }
    tracks.push({ key, label: meta.label, segments, badge });
  });

  // Siempre se muestra la línea de tiempo (aunque esta fila no tenga pistas
  // con datos) mientras exista el eje de días compartido, para que la
  // cuadrícula se vea igual en todas las tarjetas.
  const hasTimeline = days.length > 0;
  const totalW = days.length * DAY_W;
  // Presupuesto de ancho aproximado para la línea de tiempo en una hoja
  // horizontal (carta/A4) menos la columna de etiquetas y márgenes.
  const printScale = Math.min(1, 850 / totalW);
  const todayIso = new Date().toISOString().slice(0, 10);
  const todayIdx = dayIndexOf(days, todayIso);

  // Por defecto cada tarjeta se centra en la última fecha en la que se
  // registró algo EN ESA FILA, no en "hoy" -- si lo más reciente que se
  // cargó quedó varios meses atrás del día real, "hoy" cae fuera del eje
  // compartido y la línea de tiempo se queda pegada al extremo izquierdo
  // sin mostrar nada útil.
  const rowDates: string[] = [];
  row.pistas.forEach((p) => {
    if (p.fechaInicio) rowDates.push(p.fechaInicio);
    if (p.fechaFin) rowDates.push(p.fechaFin);
  });
  if (row.proyeccion?.fechaInicio) rowDates.push(row.proyeccion.fechaInicio);
  if (row.proyeccion?.fechaFin) rowDates.push(row.proyeccion.fechaFin);
  const lastRegisteredDate = rowDates.length > 0 ? rowDates.reduce((max, d) => (d > max ? d : max)) : null;
  const lastRegisteredIdx = lastRegisteredDate ? dayIndexOf(days, lastRegisteredDate) : -1;

  const updateMonthLabel = () => {
    const el = scrollRef.current;
    if (!el || days.length === 0) return;
    const idx = Math.min(days.length - 1, Math.max(0, Math.round((el.scrollLeft + el.clientWidth / 2) / DAY_W)));
    const iso = days[idx];
    const m = parseInt(iso.slice(5, 7), 10) - 1;
    setMonthLabel(`${MESES_ES[m]} ${iso.slice(0, 4)}`);
  };

  useEffect(() => {
    if (!hasTimeline) return;
    const el = scrollRef.current;
    if (!el) return;
    const targetIdx = lastRegisteredIdx !== -1 ? lastRegisteredIdx : todayIdx;
    if (targetIdx !== -1) {
      el.scrollLeft = Math.max(0, targetIdx * DAY_W - el.clientWidth / 2);
    }
    updateMonthLabel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTimeline, row.id]);

  const scrollByMonth = (dir: 1 | -1) => {
    scrollRef.current?.scrollBy({ left: dir * 30 * DAY_W, behavior: 'auto' });
    window.setTimeout(updateMonthLabel, 0);
  };

  // Franjas de fin de semana + líneas divisorias de mes — se calculan una vez por tarjeta (el eje
  // "days" ya es compartido entre todas, así que el patrón visual es idéntico fila a fila).
  const dayTicks = useMemo(() => {
    if (!hasTimeline) return { dayCells: [] as React.ReactNode[], weekendBands: [] as React.ReactNode[], monthLines: [] as React.ReactNode[] };
    const dayCells: React.ReactNode[] = [];
    const weekendBands: React.ReactNode[] = [];
    const monthLines: React.ReactNode[] = [];
    days.forEach((iso, i) => {
      const d = new Date(`${iso}T00:00:00`);
      const isWeekend = d.getDay() === 0 || d.getDay() === 6;
      const isMonthStart = i === 0 || days[i].slice(0, 7) !== days[i - 1].slice(0, 7);
      dayCells.push(
        <div key={iso} className="absolute top-0 text-center leading-[15px]" style={{ left: i * DAY_W, width: DAY_W, fontSize: 9.5, color: isWeekend ? '#1f2937' : MUTED, fontWeight: isWeekend ? 600 : 400 }}>
          {d.getDate()}
        </div>,
      );
      if (isWeekend) {
        weekendBands.push(<div key={iso} className="absolute top-0 bottom-0" style={{ left: i * DAY_W, width: DAY_W, background: 'rgba(15,23,42,0.05)' }} />);
      }
      if (isMonthStart && i > 0) {
        monthLines.push(<div key={iso} className="absolute top-0 bottom-0" style={{ left: i * DAY_W, width: 1, background: 'rgba(15,23,42,0.18)' }} />);
      }
    });
    return { dayCells, weekendBands, monthLines };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days.length]);

  return (
    <div className="seg-row-card rounded-xl overflow-hidden" style={{ border: `1px solid ${BORDER}`, background: row.isResumen ? '#fafbfc' : '#fff' }}>
      <div className="flex flex-wrap items-baseline gap-2.5 px-4 py-3">
        {row.subActividad && (
          <span className="shrink-0 font-mono text-[12px] px-2 py-0.5 rounded-md" style={{ background: ACCENT_LIGHT, color: ACCENT }}>{row.subActividad}</span>
        )}
        <p className={`text-[13.5px] flex-1 min-w-[180px] ${row.isResumen ? 'font-bold text-slate-800' : 'text-slate-800'}`} title={row.concepto}>
          {row.concepto}
        </p>
        {row.lineaProductiva && (
          <span className="shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-md" style={{ background: '#ecfdf5', color: '#047857' }}>{row.lineaProductiva}</span>
        )}
        {row.totalToneladas !== null && (
          <span className="shrink-0 text-xs" style={{ color: MUTED }}>{fmtTon(row.totalToneladas)} riego/abono</span>
        )}
        <div className="no-print shrink-0 flex items-center gap-1">
          {FILTERS.map((f) => {
            const active = activeFilters.has(f.key);
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => toggleFilter(f.key)}
                title={f.label}
                className="rounded-full px-2 py-0.5 text-[10px] font-bold border transition"
                style={
                  active
                    ? { borderColor: ACCENT, color: ACCENT, background: ACCENT_LIGHT }
                    : { borderColor: BORDER, color: '#9ca3af', background: '#fff' }
                }
              >
                {f.short}
              </button>
            );
          })}
        </div>
      </div>

      {!hasTimeline ? (
        <p className="px-4 pb-3 text-[11px] italic" style={{ color: MUTED }}>Sin fechas registradas para esta actividad.</p>
      ) : (
        <div className="px-4 pb-3">
          <div className="no-print flex items-center gap-2 mb-1">
            <button type="button" onClick={() => scrollByMonth(-1)} className="h-[22px] w-[22px] rounded-md text-[13px] leading-none" style={{ border: `1px solid ${BORDER}`, color: ACCENT }} title="Mes anterior">‹</button>
            <div className="text-xs font-bold capitalize" style={{ minWidth: 90, color: '#1f2937' }}>{monthLabel}</div>
            <button type="button" onClick={() => scrollByMonth(1)} className="h-[22px] w-[22px] rounded-md text-[13px] leading-none" style={{ border: `1px solid ${BORDER}`, color: ACCENT }} title="Mes siguiente">›</button>
          </div>

          <div className="flex items-start gap-1.5">
            <div className="shrink-0 space-y-0" style={{ width: 170 }}>
              <div style={{ height: 17 }} />
              {tracks.length === 0 ? (
                <div className="flex flex-col justify-center pr-1.5" style={{ height: 30 }}>
                  <p className="text-[8px] italic" style={{ color: MUTED }}>Sin datos en este rango</p>
                </div>
              ) : (
                tracks.map((track) => (
                  <div key={track.key} className="flex flex-col justify-center pr-1.5" style={{ height: 30, borderBottom: '1px solid rgba(15,23,42,0.06)' }}>
                    <p className="text-[8px] font-bold uppercase truncate" style={{ color: MUTED, letterSpacing: '0.01em' }}>{track.label}</p>
                    {track.badge && <p className="text-[7.5px] font-semibold truncate mt-px" style={{ color: ACCENT }}>{track.badge}</p>}
                  </div>
                ))
              )}
            </div>

            <div ref={scrollRef} onScroll={updateMonthLabel} className="seg-timeline-scroll flex-1 min-w-0 overflow-x-auto overflow-y-hidden rounded-md">
              <div className="seg-timeline-track" style={{ position: 'relative', width: totalW, ['--seg-print-scale' as string]: printScale }}>
                <div style={{ position: 'relative', height: 15, marginBottom: 2 }}>{dayTicks.dayCells}</div>
                <div style={{ position: 'relative', width: totalW, height: tracks.length === 0 ? 30 : undefined, background: '#f7f8f9', borderRadius: 4 }}>
                  {dayTicks.weekendBands}
                  {dayTicks.monthLines}
                  {todayIdx !== -1 && <div className="absolute top-0 bottom-0" style={{ left: todayIdx * DAY_W, width: 2, background: '#dc2626', zIndex: 3 }} title="Hoy" />}
                  {tracks.map((track) => (
                    <div key={track.key} style={{ position: 'relative', height: 30, margin: '1px 0', borderBottom: '1px solid rgba(15,23,42,0.06)' }}>
                      {track.segments.map((seg, idx) => {
                        const s = dayIndexOf(days, seg.start);
                        const e = dayIndexOf(days, seg.end);
                        if (s === -1 || e === -1) return null;
                        const left = s * DAY_W;
                        const width = (e - s + 1) * DAY_W;
                        return (
                          <div
                            key={idx}
                            className="seg-segment absolute rounded cursor-default"
                            style={{
                              top: 2, bottom: 2, left, width,
                              backgroundColor: seg.color,
                              boxShadow: '0 0 0 1px rgba(0,0,0,0.06)',
                              backgroundImage: 'repeating-linear-gradient(to right, rgba(0,0,0,0.16) 0, rgba(0,0,0,0.16) 1px, transparent 1px, transparent 26px)',
                            }}
                            onMouseEnter={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setHoverTip({
                                x: rect.left + rect.width / 2,
                                y: rect.top,
                                title: `${track.label} · ${seg.segLabel}`,
                                range: seg.start === seg.end ? fmtShortDate(seg.start) : `${fmtShortDate(seg.start)} → ${fmtShortDate(seg.end)}`,
                                extra: track.badge,
                              });
                            }}
                            onMouseMove={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setHoverTip((prev) => (prev ? { ...prev, x: rect.left + rect.width / 2, y: rect.top } : prev));
                            }}
                            onMouseLeave={() => setHoverTip(null)}
                          >
                            {width >= 45 && (
                              <span
                                className="absolute inset-0 flex items-center justify-center text-[9px] font-bold truncate px-1"
                                style={{ color: seg.darkText ? '#3a2e00' : '#fff', textShadow: seg.darkText ? 'none' : '0 1px 1px rgba(0,0,0,0.25)' }}
                              >
                                {seg.segLabel}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {row.lineaProductiva && (
        <div className="border-t" style={{ borderColor: BORDER }}>
          <button
            type="button"
            onClick={handleToggleInsumos}
            disabled={insumosCount === 0}
            className="no-print w-full flex items-center gap-2 px-4 py-2 text-left text-xs font-semibold disabled:cursor-default disabled:opacity-50"
            style={{ color: ACCENT }}
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isInsumosOpen ? 'rotate-180' : ''}`} />
            {insumosCount === 0 ? 'Sin insumos asociados' : isInsumosOpen ? 'Ocultar insumos' : 'Ver insumos'}
            {insumosCount > 0 && (
              <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ background: ACCENT_LIGHT, color: ACCENT }}>{insumosCount}</span>
            )}
          </button>

          {isInsumosOpen && (
            <div className="px-4 pb-3">
              {isLoadingInsumos ? (
                <p className="text-[11px] italic" style={{ color: MUTED }}>Cargando insumos...</p>
              ) : insumosError ? (
                <p className="text-[11px] text-rose-600">{insumosError}</p>
              ) : insumos && insumos.length > 0 ? (
                <div className="overflow-x-auto rounded-lg" style={{ border: `1px solid ${BORDER}` }}>
                  <table className="w-full text-[10.5px] border-collapse">
                    <thead>
                      <tr style={{ background: '#eef2f6' }}>
                        {INSUMO_COLUMNS.filter((c) => visibleInsumoColumns.includes(c.key)).map((c) => (
                          <th key={c.key} className="px-2 py-1.5 text-left font-bold whitespace-nowrap" style={{ borderBottom: `2px solid ${BORDER}`, color: '#1f2937' }}>{c.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {insumos.map((row2, idx) => {
                        const cellByKey: Record<string, React.ReactNode> = {
                          insumo: row2.insumo,
                          unidad: row2.unidad,
                          componente: row2.componente,
                          proceso: row2.proceso,
                          cantidad: row2.cantidad ?? '',
                          beneficiarios: row2.beneficiarios ?? '',
                          fechaCompra: row2.fechaCompra ? fmtShortDate(row2.fechaCompra) : '',
                          fechaEntrega: row2.fechaEntrega ? fmtShortDate(row2.fechaEntrega) : '',
                          llego: row2.llego,
                          estado: row2.estado,
                          tanda: row2.tanda,
                        };
                        return (
                          <tr key={idx} style={{ background: idx % 2 === 1 ? '#fafbfc' : '#fff' }}>
                            {INSUMO_COLUMNS.filter((c) => visibleInsumoColumns.includes(c.key)).map((c) => (
                              <td
                                key={c.key}
                                className={`px-2 py-1.5 whitespace-nowrap ${c.key === 'insumo' ? 'max-w-56 truncate' : ''} ${c.key === 'cantidad' || c.key === 'beneficiarios' ? 'text-right' : ''}`}
                                title={c.key === 'insumo' ? row2.insumo : undefined}
                                style={{ borderBottom: `1px solid ${BORDER}` }}
                              >
                                {cellByKey[c.key]}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-[11px] italic" style={{ color: MUTED }}>Sin insumos asociados.</p>
              )}
            </div>
          )}
        </div>
      )}

      {hoverTip && (
        <div
          className="no-print pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-lg px-3 py-2 text-[11px] shadow-lg"
          style={{ left: hoverTip.x, top: hoverTip.y - 8, background: '#1f2937', color: '#fff', maxWidth: 220 }}
        >
          <p className="font-bold leading-snug">{hoverTip.title}</p>
          <p className="mt-0.5 text-[10.5px]" style={{ color: '#cbd5e1' }}>{hoverTip.range}</p>
          {hoverTip.extra && <p className="mt-0.5 text-[10.5px]" style={{ color: '#a5f3fc' }}>{hoverTip.extra}</p>}
          <div className="absolute left-1/2 top-full -translate-x-1/2" style={{ width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderTop: '5px solid #1f2937' }} />
        </div>
      )}
    </div>
  );
};
