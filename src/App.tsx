import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ActiveModule,
  Project,
  Report,
  ReportType,
  Contact,
  ScheduledAlert,
  SystemNotification,
  ReportStatus,
  ReportAttachment,
  ReportTypeStep,
  Empresa,
  Rol,
  AreaConsolida,
  ValorParte,
  Aportante,
  Convenio,
  ConvenioParticipante,
  Contrato,
  ProjectEnlace,
  PeticionesConfig,
  EmailCandidate,
  ReturnAttachmentInput,
} from './types';
import { Modificatorio, isProjectSuspended, expectedReportMonths } from './utils/projectStatus';
import {
  getSemaforoStatus,
  getReportEffectiveDueDate,
} from './data/mockData';
import { Header } from './components/layout/Header';
import { SearchCommandModal } from './components/layout/SearchCommandModal';
import { Sidebar } from './components/layout/Sidebar';
import { ConfigSpace, GeoCampoSectionKey } from './components/layout/ConfigSpace';
import { DashboardView } from './components/dashboard/DashboardView';
import { ReportsListView } from './components/reports/ReportsListView';
import { NewReportWizard } from './components/reports/NewReportWizard';
import { ReportDetailModal } from './components/reports/ReportDetailModal';
import { ProjectsListView } from './components/projects/ProjectsListView';
import { ProjectDetailView } from './components/projects/ProjectDetailView';
import { ProjectPickerView } from './components/projects/ProjectPickerView';
import { HomeHubView } from './components/layout/HomeHubView';
import { SeguimientoModule } from './components/projects/SeguimientoModule';
import { PeticionesView } from './components/peticiones/PeticionesView';
import { AlertsView } from './components/alerts/AlertsView';
import { MasterListsView } from './components/master-lists/MasterListsView';
import { DriveLinksView } from './components/drive/DriveLinksView';
import { UsersManagementView, AuthorizedUser, SweepConfig, EmailLogEntry } from './components/users/UsersManagementView';
import { FileCleanerView } from './components/files/FileCleanerView';
import { PerformanceView } from './components/metrics/PerformanceView';
import { ContratacionSpace } from './components/contratacion/ContratacionSpace';
import { contratacionRequest } from './components/contratacion/contratacionShared';
import { useAuth } from './auth/AuthContext';
import { CheckCircle2, Info, X } from 'lucide-react';

const MODULE_ROUTES: Record<ActiveModule, string> = {
  dashboard: '/dashboard',
  reports: '/reports',
  new_report: '/reports/new',
  projects: '/projects',
  project_detail: '/projects/detail',
  alerts: '/alerts',
  lists: '/lists',
  drive_links: '/drive-links',
  seguimiento: '/seguimiento',
  peticiones: '/peticiones',
  users: '/usuarios',
  file_cleaner: '/limpieza-archivos',
  performance: '/rendimiento',
  contratacion: '/contratacion',
  config_home: '/configuracion',
};

// Los módulos que viven en el espacio de Configuración (ver ConfigSpace), no
// en el de Informes -- sirve para reconocer, a partir de la URL, en cuál de
// los dos espacios hay que arrancar (ver el estado `space` más abajo).
// config_home es el panel de entrada (landing con las dos zonas); el resto
// son las vistas reales de Seguimiento de Informes. GeoCampo no tiene
// módulos propios -- vive como estado local (geoCampoSection) dentro de
// ConfigSpace, no en la URL.
const CONFIG_MODULES: ActiveModule[] = ['config_home', 'lists', 'users', 'drive_links', 'file_cleaner', 'performance'];

const PATH_TO_MODULE: Partial<Record<string, ActiveModule>> = Object.fromEntries(
  Object.entries(MODULE_ROUTES).map(([mod, path]) => [path, mod as ActiveModule])
);

function mapReport(report: any): Report {
  return {
    id: String(report.id),
    consecutive: report.consecutive || '',
    projectId: String(report.projectId),
    projectName: report.projectName,
    projectBpin: report.projectBpin,
    typeId: String(report.typeId),
    typeName: report.typeName,
    month: report.month,
    year: report.year,
    dueDate: report.dueDate,
    status: report.status,
    contactIds: report.contactIds,
    primaryContactId: report.primaryContactId,
    observations: report.observations,
    history: report.history.map((h: any) => ({ status: h.status, date: h.date, userName: h.userName, comment: h.comment, emailLink: h.emailLink ?? null })),
    attachments: report.attachments.map((a: any) => ({ id: String(a.id), name: a.name, driveUrl: a.driveUrl, uploadedAt: a.uploadedAt, uploadedBy: a.uploadedBy })),
    alertRulesCount: report.alertRulesCount,
    createdAt: report.createdAt,
    currentStepId: report.currentStepId ? String(report.currentStepId) : undefined,
    currentStepName: report.currentStepName || undefined,
    currentStepIsFinal: report.currentStepIsFinal ?? undefined,
    currentStepEmailSubject: report.currentStepEmailSubject || undefined,
    isWorkflowCompleted: report.isWorkflowCompleted ?? undefined,
    revisorNombre: report.revisorNombre ?? undefined,
    fechaEntregaReal: report.fechaEntregaReal ?? undefined,
    fechaRevision: report.fechaRevision ?? undefined,
    stageInstances: report.stageInstances,
  };
}

function mapModificatorio(m: any): Modificatorio {
  return {
    id: String(m.id),
    proyectoId: String(m.proyectoId),
    numero: m.numero,
    tipo: m.tipo,
    fechaInicial: m.fechaInicial || null,
    fechaFinal: m.fechaFinal || null,
    valorInicial: m.valorInicial !== null && m.valorInicial !== undefined ? Number(m.valorInicial) : null,
    valorActual: m.valorActual !== null && m.valorActual !== undefined ? Number(m.valorActual) : null,
    titulo: m.titulo || null,
    nota: m.nota || null,
  };
}

function mapValorParte(p: any): ValorParte {
  return {
    id: String(p.id),
    proyectoId: String(p.proyectoId),
    numero: p.numero,
    concepto: p.concepto || null,
    monto: Number(p.monto),
    porcentaje: p.porcentaje !== null && p.porcentaje !== undefined ? Number(p.porcentaje) : null,
    fechaEstimada: p.fechaEstimada || null,
    estado: p.estado === 'Pagado' ? 'Pagado' : 'Pendiente',
  };
}

function mapAportante(a: any): Aportante {
  return {
    id: String(a.id),
    proyectoId: String(a.proyectoId),
    nombre: a.nombre,
    monto: Number(a.monto),
  };
}

function mapConvenio(c: any): Convenio {
  return {
    id: String(c.id),
    proyectoId: String(c.proyectoId),
    numero: c.numero,
    nombre: c.nombre || null,
  };
}

function mapConvenioParticipante(p: any): ConvenioParticipante {
  return {
    id: String(p.id),
    convenioId: String(p.convenioId),
    nombre: p.nombre,
    rol: p.rol || null,
    valor: p.valor !== null && p.valor !== undefined ? Number(p.valor) : null,
  };
}

function mapEnlace(e: any): ProjectEnlace {
  return {
    id: String(e.id),
    proyectoId: String(e.proyectoId),
    nombre: e.nombre,
    url: e.url,
  };
}

function mapContrato(c: any): Contrato {
  return {
    id: String(c.id),
    proyectoId: String(c.proyectoId),
    numero: c.numero,
    nombre: c.nombre || null,
    contratante: c.contratante || null,
    contratista: c.contratista || null,
    valor: c.valor !== null && c.valor !== undefined ? Number(c.valor) : null,
  };
}

function mapAlert(a: any): ScheduledAlert {
  return {
    id: String(a.id),
    projectId: a.projectId ? String(a.projectId) : undefined,
    projectName: a.projectName || undefined,
    reportId: a.reportId ? String(a.reportId) : undefined,
    stepId: a.stepId ? String(a.stepId) : undefined,
    name: a.name,
    schedule: a.schedule,
    time: a.time,
    type: a.type,
    recipientIds: a.recipientIds,
    active: a.active,
    nextExecution: a.nextExecution,
    emailSubjectBase: a.emailSubjectBase ?? null,
    expectedEmailSubject: a.expectedEmailSubject ?? null,
    expectedFromEmails: a.expectedFromEmails ?? [],
  };
}

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, canView, canEdit, logout } = useAuth();

  const canViewModule = (mod: ActiveModule): boolean => {
    if (mod === 'users' || mod === 'projects') return user.isAdmin;
    if (mod === 'dashboard' || mod === 'new_report' || mod === 'project_detail') {
      return mod === 'new_report' ? canView('reports') : mod === 'project_detail' ? canView('projects') : true;
    }
    // El panel de Configuración se ve si hay acceso a alguna de sus
    // secciones -- mismo criterio que la tarjeta "Ajustes" del hub y de
    // Usuarios Autorizados (PERMISSION_CARDS).
    if (mod === 'config_home') return AJUSTES_MODULES.some((m) => canView(m));
    return canView(mod as any);
  };

  // Mismo agrupamiento que las tarjetas del hub de inicio (HomeHubView) y de
  // Usuarios Autorizados (PERMISSION_CARDS): una tarjeta se puede abrir si
  // hay acceso a cualquiera de sus secciones -- si no hay a ninguna, ni la
  // tarjeta ni su espacio se pueden tocar.
  const INFORMES_MODULES = ['dashboard', 'reports', 'projects', 'alerts', 'seguimiento', 'peticiones'] as const;
  const AJUSTES_MODULES = ['lists', 'drive_links', 'file_cleaner'] as const;
  const canOpenInformes = INFORMES_MODULES.some((m) => canView(m));
  const canOpenSettings = AJUSTES_MODULES.some((m) => canView(m));

  // Cartera de Proyectos (listado completo) quedó restringida a admins; a los
  // demás usuarios el botón de "volver" los manda al Dashboard en su lugar.
  const goBackFromProjectDetail = () => goToModule(user.isAdmin ? 'projects' : 'dashboard');

  // Global State
  const [activeModule, setActiveModule] = useState<ActiveModule>(
    PATH_TO_MODULE[location.pathname] || 'dashboard'
  );

  // Qué "espacio" se ve: el hub de selección (Geo-Campo/Informes/
  // Configuración, lo primero tras el login -- arranca ahí cada vez que
  // este componente se monta de cero, que es justo cuándo debe volver a
  // aparecer), el shell operativo de Informes, o el espacio propio de
  // Configuración (separado de Informes a propósito -- ver ConfigSpace). Se
  // vuelve al hub con el botón "Inicio" de cualquiera de los otros dos
  // espacios.
  //
  // Única excepción al "siempre arranca en el hub": entrar por la URL de
  // alguno de los CONFIG_MODULES (la tarjeta "Configuración" del hub abre
  // config_home en una pestaña nueva, o alguien entra por deep-link directo
  // a un módulo puntual) arranca derecho en 'config', porque esa pestaña
  // nueva no tiene por dónde pasar por el hub primero.
  const [space, setSpace] = useState<'hub' | 'informes' | 'config' | 'contratacion'>(() => {
    const matched = PATH_TO_MODULE[location.pathname];
    if (matched === 'contratacion') return canView('contratacion') ? 'contratacion' : 'hub';
    return matched && CONFIG_MODULES.includes(matched) ? 'config' : 'hub';
  });

  // GeoCampo no tiene módulos propios en la URL -- cuál de sus 4 secciones
  // se ve dentro de Configuración es puro estado local (ver ConfigSpace).
  const [geoCampoSection, setGeoCampoSection] = useState<GeoCampoSectionKey | null>(null);

  // Keep the URL and the active module in sync: every module has a real path,
  // including sub-views like new_report/project_detail (their context, e.g.
  // currentProjectId, still lives in state, not the URL).
  const goToModule = (mod: ActiveModule) => {
    if (!canViewModule(mod)) return;
    setActiveModule(mod);
    const path = MODULE_ROUTES[mod];
    if (path && path !== location.pathname) {
      navigate(path);
    }
  };

  useEffect(() => {
    if (location.pathname === '/') {
      navigate('/dashboard', { replace: true });
      return;
    }
    const matched = PATH_TO_MODULE[location.pathname];
    if (matched && canViewModule(matched)) {
      setActiveModule(matched);
      // Contratación no vive en el shell de Informes: su URL abre su propio
      // espacio, y salir de ella (p.ej. botón Atrás) vuelve al hub.
      setSpace((prev) => (matched === 'contratacion' ? 'contratacion' : prev === 'contratacion' ? 'hub' : prev));
    } else {
      navigate('/dashboard', { replace: true });
    }
  }, [location.pathname]);

  // Mide eficiencia del lado del navegador para el panel de Rendimiento del
  // Sistema: cuánto tardó en cargar esta carga de página (Navigation Timing)
  // y cualquier error de JS/promesa sin capturar -- una sola vez por carga
  // real de la app, nunca debe poder romper nada si falla el envío.
  useEffect(() => {
    const sendBeacon = (body: Record<string, unknown>) => {
      fetch('/api/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => {});
    };

    const reportPageLoad = () => {
      const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      if (nav) {
        sendBeacon({ type: 'page_load', route: window.location.pathname, durationMs: nav.loadEventEnd - nav.startTime });
      }
    };
    if (document.readyState === 'complete') reportPageLoad();
    else window.addEventListener('load', reportPageLoad, { once: true });

    const handleError = (event: ErrorEvent) => {
      sendBeacon({ type: 'error', route: window.location.pathname, errorMessage: event.message?.slice(0, 500) });
    };
    const handleRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
      sendBeacon({ type: 'error', route: window.location.pathname, errorMessage: reason?.slice(0, 500) });
    };
    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleRejection);
    return () => {
      window.removeEventListener('load', reportPageLoad);
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleRejection);
    };
  }, []);

  const [projects, setProjects] = useState<Project[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [reportTypes, setReportTypes] = useState<ReportType[]>([]);
  const [reportTypeSteps, setReportTypeSteps] = useState<ReportTypeStep[]>([]);
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUser[]>([]);
  const [sweeps, setSweeps] = useState<SweepConfig[]>([]);
  const [emailLog, setEmailLog] = useState<EmailLogEntry[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [roles, setRoles] = useState<Rol[]>([]);
  const [areasConsolida, setAreasConsolida] = useState<AreaConsolida[]>([]);
  const [peticionesConfig, setPeticionesConfig] = useState<PeticionesConfig>({ driveRootFolderId: null, driveRootFolderUrl: null });
  const [alerts, setAlerts] = useState<ScheduledAlert[]>([]);
  const [currentProjectModificatorios, setCurrentProjectModificatorios] = useState<Modificatorio[]>([]);
  const [currentProjectValorPartes, setCurrentProjectValorPartes] = useState<ValorParte[]>([]);
  const [currentProjectAportantes, setCurrentProjectAportantes] = useState<Aportante[]>([]);
  const [currentProjectConvenios, setCurrentProjectConvenios] = useState<Convenio[]>([]);
  const [currentProjectConvenioParticipantes, setCurrentProjectConvenioParticipantes] = useState<ConvenioParticipante[]>([]);
  const [currentProjectEnlaces, setCurrentProjectEnlaces] = useState<ProjectEnlace[]>([]);
  const [currentProjectContratos, setCurrentProjectContratos] = useState<Contrato[]>([]);
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(true);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  // Context & Selections
  // El proyecto elegido queda en localStorage para que una recarga no
  // devuelva a la pantalla de tarjetas -- se valida contra la lista real de
  // proyectos accesibles una vez carga el workspace (ver loadWorkspace).
  const [currentProjectId, setCurrentProjectIdRaw] = useState<string>('');
  // Proyectos donde un admin activó la ventana de Contratación. null = aún
  // cargando. Si la consulta falla (p.ej. migración 060 sin ejecutar) queda
  // vacío: la ventana no aparece y el resto de la app sigue igual.
  const [contratacionProjectIds, setContratacionProjectIds] = useState<string[] | null>(null);
  useEffect(() => {
    if (!canView('contratacion')) return;
    contratacionRequest<string[]>('GET', { kind: 'contratacionProyectos' })
      .then(setContratacionProjectIds)
      .catch(() => setContratacionProjectIds([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const selectProject = (projId: string) => {
    setCurrentProjectIdRaw(projId);
    try { localStorage.setItem('currentProjectId', projId); } catch { /* localStorage puede no estar disponible */ }
  };
  const clearCurrentProject = () => {
    setCurrentProjectIdRaw('');
    try { localStorage.removeItem('currentProjectId'); } catch { /* localStorage puede no estar disponible */ }
  };
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [reportsFilterStatus, setReportsFilterStatus] = useState<string>('all');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ id: string; text: string; type: 'success' | 'info' } | null>(null);

  // Atajo global ⌘K / Ctrl+K para abrir la búsqueda, desde cualquier pantalla.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const showToast = (text: string, type: 'success' | 'info' = 'success') => {
    setToastMessage({ id: String(Date.now()), text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  // Aterriza aquí tras el reconectar automático de Drive/Gmail/Sheets
  // (AuthContext.tsx redirige a un admin si esa conexión compartida no
  // estaba sana) -- un toast de confirmación en vez de un aterrizaje mudo.
  useEffect(() => {
    const driveResult = new URLSearchParams(window.location.search).get('drive');
    if (driveResult === 'connected') {
      showToast('Conexión con Google renovada.', 'success');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (driveResult === 'no-autorizado') {
      // La conexión compartida de Google solo la puede cambiar un administrador.
      showToast('Solo un administrador puede cambiar la conexión de Google de la app.', 'info');
      window.history.replaceState({}, '', window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const loadWorkspace = async () => {
      try {
        const [projectsResponse, catalogsResponse] = await Promise.all([
          fetch('/api/projects'),
          fetch('/api/catalogs'),
        ]);
        const projectsPayload = await projectsResponse.json();
        const catalogsPayload = await catalogsResponse.json();

        if (!projectsResponse.ok) {
          throw new Error(projectsPayload.errors?.[0] || 'No fue posible consultar los proyectos.');
        }
        if (!catalogsResponse.ok) {
          throw new Error(catalogsPayload.errors?.[0] || 'No fue posible consultar los catálogos.');
        }

        const loadedProjects: Project[] = projectsPayload.data.map((project: {
          id: string | number;
          name: string;
          bpin: string;
          company_name: string;
          applicable_type_ids: Array<string | number>;
          autoAlertsEnabled: boolean;
          startDate: string | null;
          endDate: string | null;
          active: boolean;
          objetivoGeneral: string | null;
          municipios: string | null;
          supervisor: string | null;
          valorInicial: number | string | null;
        }) => ({
          id: String(project.id),
          name: project.name,
          bpin: project.bpin,
          company: project.company_name,
          generalStatus: 'En Inicio',
          autoAlertsEnabled: Boolean(project.autoAlertsEnabled),
          applicableTypeIds: project.applicable_type_ids.map(String),
          startDate: project.startDate || '',
          endDate: project.endDate || '',
          active: project.active !== false,
          objetivoGeneral: project.objetivoGeneral || null,
          municipios: project.municipios || null,
          supervisor: project.supervisor || null,
          valorInicial: project.valorInicial !== null && project.valorInicial !== undefined ? Number(project.valorInicial) : null,
        }));

        setProjects(loadedProjects);
        setReportTypes(catalogsPayload.data.reportTypes);
        setReportTypeSteps(catalogsPayload.data.reportTypeSteps || []);
        setAuthorizedUsers((catalogsPayload.data.authorizedUsers || []).map((u: any) => ({
          ...u,
          projectIds: Array.isArray(u.projectIds) ? u.projectIds.map(String) : null,
        })));
        setSweeps(catalogsPayload.data.sweeps || []);
        setEmailLog(catalogsPayload.data.emailLog || []);
        setContacts(catalogsPayload.data.contacts);
        setEmpresas(catalogsPayload.data.empresas || []);
        setRoles(catalogsPayload.data.roles || []);
        setAreasConsolida(catalogsPayload.data.areasConsolida || []);
        setPeticionesConfig(catalogsPayload.data.peticionesConfig || { driveRootFolderId: null, driveRootFolderUrl: null });

        // Restaura el proyecto elegido en una sesión anterior (si sigue
        // siendo uno al que esta cuenta tiene acceso); si no hay nada
        // guardado pero solo hay UN proyecto accesible, se entra directo a
        // ese -- no tiene sentido pedirle elegir entre uno solo.
        let storedProjectId = '';
        try { storedProjectId = localStorage.getItem('currentProjectId') || ''; } catch { /* ignorar */ }
        const restoredProjectId = storedProjectId && loadedProjects.some((p) => p.id === storedProjectId)
          ? storedProjectId
          : loadedProjects.length === 1
            ? loadedProjects[0].id
            : '';
        if (restoredProjectId) selectProject(restoredProjectId);

        setWorkspaceError(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'No fue posible cargar el espacio de trabajo.';
        setWorkspaceError(message);
        showToast(message, 'info');
      } finally {
        setIsLoadingWorkspace(false);
      }
    };

    void loadWorkspace();
  }, []);

  // Informes y alertas quedan acotados al proyecto activo -- se recargan
  // cada vez que cambia (al elegirlo en las tarjetas, o con el selector del
  // header). Antes de elegir un proyecto no hay nada que mostrar todavía.
  useEffect(() => {
    if (!currentProjectId) {
      setReports([]);
      setAlerts([]);
      setCurrentProjectModificatorios([]);
      setCurrentProjectValorPartes([]);
      setCurrentProjectAportantes([]);
      setCurrentProjectConvenios([]);
      setCurrentProjectConvenioParticipantes([]);
      setCurrentProjectEnlaces([]);
      setCurrentProjectContratos([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [reportsResponse, alertsResponse, modificatoriosResponse, valorPartesResponse, aportantesResponse, conveniosResponse, convenioParticipantesResponse, enlacesResponse, contratosResponse] = await Promise.all([
          fetch(`/api/reports?projectId=${currentProjectId}`),
          fetch(`/api/alerts?projectId=${currentProjectId}`),
          fetch(`/api/projects?modificatorios=list&projectId=${currentProjectId}`),
          fetch(`/api/projects?valorPartes=list&projectId=${currentProjectId}`),
          fetch(`/api/projects?aportantes=list&projectId=${currentProjectId}`),
          fetch(`/api/projects?convenios=list&projectId=${currentProjectId}`),
          fetch(`/api/projects?convenioParticipantes=list&projectId=${currentProjectId}`),
          fetch(`/api/projects?enlaces=list&projectId=${currentProjectId}`),
          fetch(`/api/projects?contratos=list&projectId=${currentProjectId}`),
        ]);
        const reportsPayload = await reportsResponse.json();
        const alertsPayload = await alertsResponse.json();
        const modificatoriosPayload = await modificatoriosResponse.json();
        const valorPartesPayload = await valorPartesResponse.json();
        const aportantesPayload = await aportantesResponse.json();
        const conveniosPayload = await conveniosResponse.json();
        const convenioParticipantesPayload = await convenioParticipantesResponse.json();
        const enlacesPayload = await enlacesResponse.json();
        const contratosPayload = await contratosResponse.json();
        if (!reportsResponse.ok) throw new Error(reportsPayload.errors?.[0] || 'No fue posible consultar los informes.');
        if (!alertsResponse.ok) throw new Error(alertsPayload.errors?.[0] || 'No fue posible consultar las alertas.');
        if (cancelled) return;
        setReports(reportsPayload.data.map(mapReport));
        setAlerts(alertsPayload.data.map(mapAlert));
        setCurrentProjectModificatorios(modificatoriosResponse.ok ? modificatoriosPayload.data.map(mapModificatorio) : []);
        setCurrentProjectValorPartes(valorPartesResponse.ok ? valorPartesPayload.data.map(mapValorParte) : []);
        setCurrentProjectAportantes(aportantesResponse.ok ? aportantesPayload.data.map(mapAportante) : []);
        setCurrentProjectConvenios(conveniosResponse.ok ? conveniosPayload.data.map(mapConvenio) : []);
        setCurrentProjectConvenioParticipantes(convenioParticipantesResponse.ok ? convenioParticipantesPayload.data.map(mapConvenioParticipante) : []);
        setCurrentProjectEnlaces(enlacesResponse.ok ? enlacesPayload.data.map(mapEnlace) : []);
        setCurrentProjectContratos(contratosResponse.ok ? contratosPayload.data.map(mapContrato) : []);
      } catch (error) {
        if (!cancelled) {
          showToast(error instanceof Error ? error.message : 'No fue posible cargar los informes y alertas de este proyecto.', 'info');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentProjectId]);

  const currentProject = projects.find((p) => p.id === currentProjectId) || null;
  const isCurrentProjectSuspended = isProjectSuspended(currentProjectModificatorios);
  const currentProjectExpectedMonths = currentProject ? expectedReportMonths(currentProject, currentProjectModificatorios) : null;

  // Counts for sidebar
  const pendingReportsCount = reports.filter((r) => r.status !== 'Enviado').length;
  const urgentReportsCount = reports.filter((r) => {
    const s = getSemaforoStatus(getReportEffectiveDueDate(r), r.status);
    return s === 'vencido' || s === 'proximo';
  }).length;
  const activeAlertsCount = alerts.filter((a) => a.active).length;

  // Handlers
  const handleSelectProjectFromHeader = (projId: string) => {
    selectProject(projId);
    showToast(`Proyecto activo cambiado a: ${projects.find((p) => p.id === projId)?.name}`, 'info');
  };

  const handleNavigateToReport = (reportId: string) => {
    setSelectedReportId(reportId);
  };

  const handleOpenNewReport = (preselectedProjId?: string) => {
    if (preselectedProjId) {
      selectProject(preselectedProjId);
    }
    goToModule('new_report');
  };

  const handleViewAllReports = (filterStatus?: string) => {
    setReportsFilterStatus(filterStatus || 'all');
    goToModule('reports');
  };

  const handleSelectProjectDetail = (projId: string) => {
    selectProject(projId);
    goToModule('project_detail');
  };

  const handleCreateProject = async (projectInput: { name: string; bpin: string; company: string }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(projectInput),
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.errors?.[0] || 'No fue posible crear el proyecto.');
    }

    const project = payload.data;
    setProjects((prev) => [
      {
        id: String(project.id),
        name: project.name,
        bpin: project.bpin,
        company: project.company_name,
        generalStatus: 'En Inicio',
        autoAlertsEnabled: Boolean(project.autoAlertsEnabled),
        applicableTypeIds: [],
        startDate: '',
        endDate: '',
      },
      ...prev,
    ]);
    showToast('Proyecto registrado en Neon.', 'success');
  };

  // Report creation
  const handleRefetchReports = async () => {
    const response = await fetch(`/api/reports?projectId=${currentProjectId}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible recargar los informes.');
    setReports(payload.data.map(mapReport));
  };

  // Cualquier acción que pueda crear/cerrar alertas de paso en el backend
  // (crear informe, avanzar o cambiar el paso a mano) debe llamar esto para
  // que la pestaña "Alertas Vinculadas" no se quede mostrando datos viejos
  // hasta el próximo refresh de página.
  const refetchAlerts = async () => {
    const alertsResponse = await fetch(`/api/alerts?projectId=${currentProjectId}`);
    const alertsPayload = await alertsResponse.json();
    if (alertsResponse.ok) {
      setAlerts(alertsPayload.data.map(mapAlert));
    }
  };

  const refetchModificatorios = async () => {
    const response = await fetch(`/api/projects?modificatorios=list&projectId=${currentProjectId}`);
    const payload = await response.json();
    if (response.ok) {
      setCurrentProjectModificatorios(payload.data.map(mapModificatorio));
    }
  };

  const handleCreateModificatorio = async (data: {
    numero: string; tipo: string; fechaInicial?: string; fechaFinal?: string;
    valorInicial?: number | null; valorActual?: number | null; titulo?: string; nota?: string;
  }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'modificatorioCreate', data: { projectId: Number(currentProjectId), ...data } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el modificatorio.');
    await refetchModificatorios();
    showToast('Modificatorio guardado.', 'success');
  };

  const handleUpdateModificatorio = async (id: string, data: Partial<{
    numero: string; tipo: string; fechaInicial: string | null; fechaFinal: string | null;
    valorInicial: number | null; valorActual: number | null; titulo: string | null; nota: string | null;
  }>) => {
    const response = await fetch('/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'modificatorioUpdate', id: Number(id), data }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el modificatorio.');
    await refetchModificatorios();
    showToast('Modificatorio actualizado.', 'success');
  };

  const handleDeleteModificatorio = async (id: string) => {
    const response = await fetch(`/api/projects?modificatorio=${id}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el modificatorio.');
    await refetchModificatorios();
    showToast('Modificatorio eliminado.', 'success');
  };

  const refetchValorPartes = async () => {
    const response = await fetch(`/api/projects?valorPartes=list&projectId=${currentProjectId}`);
    const payload = await response.json();
    if (response.ok) {
      setCurrentProjectValorPartes(payload.data.map(mapValorParte));
    }
  };

  const handleCreateValorParte = async (data: {
    numero: string; concepto?: string; monto: number; porcentaje?: number | null; fechaEstimada?: string; estado?: string;
  }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'valorParteCreate', data: { projectId: Number(currentProjectId), ...data } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar la parte.');
    await refetchValorPartes();
    showToast('Parte del valor guardada.', 'success');
  };

  const handleUpdateValorParte = async (id: string, data: Partial<{
    numero: string; concepto: string | null; monto: number; porcentaje: number | null; fechaEstimada: string | null; estado: string;
  }>) => {
    const response = await fetch('/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'valorParteUpdate', id: Number(id), data }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar la parte.');
    await refetchValorPartes();
    showToast('Parte del valor actualizada.', 'success');
  };

  const handleDeleteValorParte = async (id: string) => {
    const response = await fetch(`/api/projects?valorParte=${id}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar la parte.');
    await refetchValorPartes();
    showToast('Parte del valor eliminada.', 'success');
  };

  const refetchAportantes = async () => {
    const response = await fetch(`/api/projects?aportantes=list&projectId=${currentProjectId}`);
    const payload = await response.json();
    if (response.ok) {
      setCurrentProjectAportantes(payload.data.map(mapAportante));
    }
  };

  const handleCreateAportante = async (data: { nombre: string; monto: number }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'aportanteCreate', data: { projectId: Number(currentProjectId), ...data } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el aportante.');
    await refetchAportantes();
    showToast('Aportante guardado.', 'success');
  };

  const handleUpdateAportante = async (id: string, data: Partial<{ nombre: string; monto: number }>) => {
    const response = await fetch('/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'aportanteUpdate', id: Number(id), data }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el aportante.');
    await refetchAportantes();
    showToast('Aportante actualizado.', 'success');
  };

  const handleDeleteAportante = async (id: string) => {
    const response = await fetch(`/api/projects?aportante=${id}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el aportante.');
    await refetchAportantes();
    showToast('Aportante eliminado.', 'success');
  };

  const refetchConvenios = async () => {
    const response = await fetch(`/api/projects?convenios=list&projectId=${currentProjectId}`);
    const payload = await response.json();
    if (response.ok) {
      setCurrentProjectConvenios(payload.data.map(mapConvenio));
    }
  };

  const handleCreateConvenio = async (data: { numero: string; nombre?: string }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'convenioCreate', data: { projectId: Number(currentProjectId), ...data } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el convenio.');
    await refetchConvenios();
    showToast('Convenio guardado.', 'success');
  };

  const handleUpdateConvenio = async (id: string, data: Partial<{ numero: string; nombre: string | null }>) => {
    const response = await fetch('/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'convenioUpdate', id: Number(id), data }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el convenio.');
    await refetchConvenios();
    showToast('Convenio actualizado.', 'success');
  };

  const handleDeleteConvenio = async (id: string) => {
    const response = await fetch(`/api/projects?convenio=${id}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el convenio.');
    await refetchConvenios();
    await refetchConvenioParticipantes();
    showToast('Convenio eliminado.', 'success');
  };

  const refetchConvenioParticipantes = async () => {
    const response = await fetch(`/api/projects?convenioParticipantes=list&projectId=${currentProjectId}`);
    const payload = await response.json();
    if (response.ok) {
      setCurrentProjectConvenioParticipantes(payload.data.map(mapConvenioParticipante));
    }
  };

  const handleCreateConvenioParticipante = async (data: { convenioId: string; nombre: string; rol?: string; valor?: number | null }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'convenioParticipanteCreate', data: { ...data, convenioId: Number(data.convenioId) } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el participante.');
    await refetchConvenioParticipantes();
    showToast('Participante del convenio guardado.', 'success');
  };

  const handleUpdateConvenioParticipante = async (id: string, data: Partial<{ nombre: string; rol: string | null; valor: number | null }>) => {
    const response = await fetch('/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'convenioParticipanteUpdate', id: Number(id), data }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el participante.');
    await refetchConvenioParticipantes();
    showToast('Participante del convenio actualizado.', 'success');
  };

  const handleDeleteConvenioParticipante = async (id: string) => {
    const response = await fetch(`/api/projects?convenioParticipante=${id}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el participante.');
    await refetchConvenioParticipantes();
    showToast('Participante del convenio eliminado.', 'success');
  };

  const refetchEnlaces = async () => {
    const response = await fetch(`/api/projects?enlaces=list&projectId=${currentProjectId}`);
    const payload = await response.json();
    if (response.ok) {
      setCurrentProjectEnlaces(payload.data.map(mapEnlace));
    }
  };

  const handleCreateEnlace = async (data: { nombre: string; url: string }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'enlaceCreate', data: { projectId: Number(currentProjectId), ...data } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el enlace.');
    await refetchEnlaces();
    showToast('Enlace guardado.', 'success');
  };

  const handleUpdateEnlace = async (id: string, data: Partial<{ nombre: string; url: string }>) => {
    const response = await fetch('/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'enlaceUpdate', id: Number(id), data }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el enlace.');
    await refetchEnlaces();
    showToast('Enlace actualizado.', 'success');
  };

  const handleDeleteEnlace = async (id: string) => {
    const response = await fetch(`/api/projects?enlace=${id}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el enlace.');
    await refetchEnlaces();
    showToast('Enlace eliminado.', 'success');
  };

  const refetchContratos = async () => {
    const response = await fetch(`/api/projects?contratos=list&projectId=${currentProjectId}`);
    const payload = await response.json();
    if (response.ok) {
      setCurrentProjectContratos(payload.data.map(mapContrato));
    }
  };

  const handleCreateContrato = async (data: {
    numero: string; nombre?: string; contratante?: string; contratista?: string; valor?: number | null;
  }) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'contratoCreate', data: { projectId: Number(currentProjectId), ...data } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el contrato.');
    await refetchContratos();
    showToast('Contrato guardado.', 'success');
  };

  const handleUpdateContrato = async (id: string, data: Partial<{
    numero: string; nombre: string | null; contratante: string | null; contratista: string | null; valor: number | null;
  }>) => {
    const response = await fetch('/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'contratoUpdate', id: Number(id), data }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el contrato.');
    await refetchContratos();
    showToast('Contrato actualizado.', 'success');
  };

  const handleDeleteContrato = async (id: string) => {
    const response = await fetch(`/api/projects?contrato=${id}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el contrato.');
    await refetchContratos();
    showToast('Contrato eliminado.', 'success');
  };

  const handleSubmitNewReport = async (input: {
    projectId: string;
    typeId: string;
    month: string;
    year: number;
    status: ReportStatus;
    observations: string;
    attachments: ReportAttachment[];
  }) => {
    const response = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible crear el informe.');

    let newReport: Report = payload.data;
    for (const attachment of input.attachments) {
      const attachResponse = await fetch('/api/reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'attachment', reportId: newReport.id, attachment }),
      });
      const attachPayload = await attachResponse.json();
      if (attachResponse.ok) newReport = attachPayload.data;
    }

    setReports((prev) => [newReport, ...prev]);
    await refetchAlerts();
    goToModule('reports');
    setSelectedReportId(newReport.id);
    showToast(`Informe ${newReport.consecutive} creado y registrado con éxito.`, 'success');

    const newNotif: SystemNotification = {
      id: `notif-${Date.now()}`,
      title: `Nuevo Informe Registrado: ${newReport.consecutive}`,
      message: `Se registró el informe "${newReport.typeName}" para el proyecto ${newReport.projectName}.`,
      severity: 'info',
      timestamp: 'Justo ahora',
      read: false,
      relatedReportId: newReport.id,
      relatedProjectId: newReport.projectId,
    };
    setNotifications([newNotif, ...notifications]);
  };

  // Report status transition
  const handleUpdateReportStatus = async (reportId: string, newStatus: ReportStatus, comment: string) => {
    try {
      const response = await fetch('/api/reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'status', reportId, status: newStatus, comment }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el estado.');
      setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
      showToast(`Estado del informe actualizado a "${newStatus}" con trazabilidad.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar el estado.', 'info');
    }
  };

  const handleAddReportAttachment = async (reportId: string, attachment: ReportAttachment) => {
    try {
      const response = await fetch('/api/reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'attachment', reportId, attachment }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible adjuntar el archivo.');
      setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
      showToast(`Archivo "${attachment.name}" adjuntado correctamente.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible adjuntar el archivo.', 'info');
    }
  };

  const handleEditReport = async (
    reportId: string,
    updates: { month?: string; dueDate?: string; contactIds?: string[]; primaryContactId?: string; observations?: string }
  ) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'edit', reportId, ...updates }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible editar el informe.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    showToast('Informe actualizado.', 'success');
  };

  const handleEditReportStage = async (reportId: string, stepId: string, updates: { startDate?: string | null; dueDate?: string | null; fromEmail?: string | null }) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'edit_stage', reportId, stepId: Number(stepId), ...updates }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible editar la etapa.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    showToast('Etapa actualizada.', 'success');
  };

  const handleDeleteReportStageProgress = async (reportId: string, stepId: string) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'deleteStageProgress', reportId, stepId: Number(stepId) }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el avance de la etapa.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    showToast('Avance de la etapa eliminado. Queda pendiente de nuevo.', 'success');
  };

  const handleSetCurrentStep = async (reportId: string, stepId: string, comment: string, attachments?: ReturnAttachmentInput[]) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'setCurrentStep', reportId, stepId: Number(stepId), comment, attachments, userName: user.name || user.email }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible cambiar el paso actual.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    await refetchAlerts();
    if (payload.meta?.isReturning) {
      showToast(
        payload.meta.emailSent
          ? 'Devuelto al paso anterior: se avisó por correo a los responsables con la observación.'
          : 'Devuelto al paso anterior, pero no se pudo enviar el correo de aviso (revisa la conexión de Google).',
        payload.meta.emailSent ? 'success' : 'info',
      );
    } else {
      showToast('Paso actual del informe actualizado.', 'success');
    }
  };

  const handleUndoStep = async (reportId: string, stepId: string) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'undoStep', reportId, stepId: Number(stepId), userName: user.name || user.email }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible deshacer los pasos.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    await refetchAlerts();
    showToast('Deshecho: queda como si esos pasos no hubieran pasado. No se notificó a nadie.', 'success');
  };

  const handleSetPrimaryContact = async (reportId: string, contactId: string) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'setPrimaryContact', reportId, contactId: Number(contactId) }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible cambiar el responsable principal.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    showToast('Responsable principal actualizado.', 'success');
  };

  const handleDeleteReport = async (reportId: string) => {
    const response = await fetch(`/api/reports?reportId=${encodeURIComponent(reportId)}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el informe.');
    setReports((prev) => prev.filter((rep) => rep.id !== reportId));
    setSelectedReportId(null);
    showToast('Informe eliminado.', 'success');
  };

  const handleAdvanceReportStep = async (reportId: string) => {
    try {
      const response = await fetch('/api/reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'advance_step', reportId, userName: user.name || user.email }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible avanzar el paso.');
      setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
      await refetchAlerts();
      showToast('Paso del flujo actualizado. Las alertas del paso anterior se detuvieron.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible avanzar el paso.', 'info');
    }
  };

  const handleSearchCandidateEmails = async (reportId: string): Promise<EmailCandidate[]> => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'searchCandidateEmails', reportId }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible buscar correos.');
    return payload.data.candidates || [];
  };

  const handleConfirmCandidateEmail = async (reportId: string, messageId: string) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirmCandidateEmail', reportId, messageId }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible confirmar el correo.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    await refetchAlerts();
    showToast('Correo confirmado. El paso del flujo avanzó.', 'success');
  };

  const handleDismissCandidateEmail = async (reportId: string, messageId: string) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'dismissCandidateEmail', reportId, messageId }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible descartar el correo.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    showToast('Correo marcado como inválido. El recordatorio se reanuda.', 'success');
  };

  const handleSearchStageCandidateEmails = async (reportId: string, stepId: string, subject?: string): Promise<EmailCandidate[]> => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'searchStageCandidateEmails', reportId, stepId: Number(stepId), subject }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible buscar correos.');
    return payload.data.candidates || [];
  };

  const handleAttachStageEmail = async (reportId: string, stepId: string, messageId: string) => {
    const response = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'attachStageEmail', reportId, stepId: Number(stepId), messageId }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible asociar el correo.');
    setReports((prev) => prev.map((rep) => (rep.id === reportId ? payload.data : rep)));
    showToast('Correo asociado a la etapa.', 'success');
  };

  // Project settings
  const handleToggleProjectAutoAlerts = async (projectId: string) => {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const newState = !project.autoAlertsEnabled;
    try {
      const response = await fetch('/api/projects', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: Number(projectId), autoAlertsEnabled: newState }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el cambio.');
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, autoAlertsEnabled: newState } : p)));
      showToast(
        newState ? `Alertas automáticas activadas para ${project.name}` : `Alertas automáticas desactivadas para ${project.name}`,
        'info',
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible guardar el cambio.', 'info');
    }
  };

  const handleToggleProjectContratacion = async (projectId: string) => {
    const active = !contratacionProjectIds?.includes(projectId);
    try {
      await contratacionRequest('PATCH', {}, { kind: 'contratacionProyectos', data: { projectId: Number(projectId), active } });
      setContratacionProjectIds((prev) => [...(prev ?? []).filter((id) => id !== projectId), ...(active ? [projectId] : [])]);
      showToast(active ? 'Contratación activada en este proyecto.' : 'Contratación desactivada. El personal y las cuentas se conservan.', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible guardar el cambio.', 'info');
    }
  };

  // Decide si un proyecto aparece en la pantalla de tarjetas tras iniciar
  // sesión -- desactivarlo no saca a nadie que ya lo tenga abierto, solo lo
  // oculta la próxima vez que alguien elija proyecto.
  const handleToggleProjectActive = async (projectId: string) => {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const newState = !project.active;
    try {
      const response = await fetch('/api/projects', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: Number(projectId), active: newState }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el cambio.');
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, active: newState } : p)));
      showToast(newState ? `"${project.name}" marcado como activo.` : `"${project.name}" marcado como inactivo.`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible guardar el cambio.', 'info');
    }
  };

  const handleUpdateProjectApplicableTypes = async (projectId: string, newTypeIds: string[]) => {
    try {
      const response = await fetch('/api/projects', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: Number(projectId), applicableTypeIds: newTypeIds }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar los tipos aplicables.');
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, applicableTypeIds: payload.data.applicableTypeIds ?? newTypeIds } : p))
      );
      showToast('Configuración de tipos aplicables actualizada para el proyecto.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible guardar los tipos aplicables.', 'info');
    }
  };

  const handleUpdateProjectVigencia = async (projectId: string, startDate: string, endDate: string) => {
    try {
      const response = await fetch('/api/projects', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: projectId, startDate, endDate }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar la vigencia.');
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, startDate: payload.data.startDate || '', endDate: payload.data.endDate || '' } : p))
      );
      showToast('Vigencia del proyecto actualizada.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar la vigencia.', 'info');
    }
  };

  const handleUpdateProjectInfo = async (projectId: string, updates: {
    objetivoGeneral?: string; municipios?: string; supervisor?: string; valorInicial?: number | null;
  }) => {
    try {
      const response = await fetch('/api/projects', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: projectId, ...updates }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar la información del proyecto.');
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId
          ? { ...p, objetivoGeneral: payload.data.objetivoGeneral ?? null, municipios: payload.data.municipios ?? null, supervisor: payload.data.supervisor ?? null, valorInicial: payload.data.valorInicial !== null && payload.data.valorInicial !== undefined ? Number(payload.data.valorInicial) : null }
          : p))
      );
      showToast('Información del proyecto actualizada.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar la información del proyecto.', 'info');
    }
  };

  // Alerts
  const handleToggleAlertActive = async (alertId: string) => {
    const current = alerts.find((a) => a.id === alertId);
    if (!current) return;
    const nextActive = !current.active;
    try {
      const response = await fetch('/api/alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alertId, active: nextActive }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar la alerta.');
      setAlerts((prev) => prev.map((a) => (a.id === alertId ? payload.data : a)));
      showToast(nextActive ? `Regla "${current.name}" activada.` : `Regla "${current.name}" pausada.`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar la alerta.', 'info');
    }
  };

  const handleAddNewAlert = async (draft: {
    projectId?: string;
    name: string;
    schedule: string;
    time: string;
    type: ScheduledAlert['type'];
    recipientIds: string[];
  }) => {
    try {
      const response = await fetch('/api/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible crear la alerta.');
      setAlerts((prev) => [payload.data, ...prev]);
      showToast(`Regla de alerta "${draft.name}" programada exitosamente.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible crear la alerta.', 'info');
      throw error;
    }
  };

  const handleUpdateAlert = async (
    alertId: string,
    draft: {
      projectId?: string;
      name: string;
      schedule: string;
      time: string;
      type: ScheduledAlert['type'];
      recipientIds: string[];
      emailSubjectBase?: string;
    }
  ) => {
    try {
      const response = await fetch('/api/alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alertId, ...draft }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar la alerta.');
      setAlerts((prev) => prev.map((a) => (a.id === alertId ? payload.data : a)));
      showToast(`Regla de alerta "${draft.name}" actualizada.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar la alerta.', 'info');
      throw error;
    }
  };

  const handleDeleteAlert = async (alertId: string) => {
    try {
      const response = await fetch(`/api/alerts?alertId=${encodeURIComponent(alertId)}`, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar la alerta.');
      setAlerts((prev) => prev.filter((a) => a.id !== alertId));
      showToast('Regla de alerta eliminada.', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible eliminar la alerta.', 'info');
      throw error;
    }
  };

  const handleToggleContactAlarm = async (contactId: string, enabled: boolean) => {
    try {
      const response = await fetch('/api/catalogs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'contact', contactId: Number(contactId), data: { hasNotificationAlarm: enabled } }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar la alarma.');
      setContacts((prev) => prev.map((c) => (c.id === contactId ? { ...c, hasNotificationAlarm: payload.data.hasNotificationAlarm } : c)));
      showToast(enabled ? 'Alarma activada.' : 'Alarma desactivada.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar la alarma.', 'info');
      throw error;
    }
  };

  const handleSimulateAlertTrigger = async (alert: ScheduledAlert) => {
    const recipients = alert.recipientIds
      .map((id) => contacts.find((contact) => contact.id === id))
      .filter((contact): contact is Contact => Boolean(contact?.email))
      .map((contact) => ({ email: contact.email, name: contact.name }));

    const response = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send', alert, recipients }),
    });
    const payload = await response.json();

    if (!response.ok) {
      showToast(payload.errors?.[0] || 'No fue posible enviar la alerta.', 'info');
      return;
    }

    const newNotif: SystemNotification = {
      id: `notif-${Date.now()}`,
      title: `Disparo de Alerta: ${alert.name}`,
      message: `Se envió recordatorio a ${alert.recipientIds.length} contacto(s) para el proyecto ${alert.projectName || 'general'}.`,
      severity: alert.type === 'Vencimiento' ? 'critical' : 'warning',
      timestamp: 'Hace un momento',
      read: false,
      relatedProjectId: alert.projectId,
    };
    setNotifications([newNotif, ...notifications]);
    showToast(`Correo enviado por Google Apps Script a ${payload.data.recipientCount} destinatario(s).`, 'success');
  };

  // Notifications
  const handleMarkNotificationAsRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  };

  const handleClearAllNotifications = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    showToast('Todas las notificaciones marcadas como leídas.', 'info');
  };

  // Master Lists
  const handleAddReportType = async (newType: ReportType) => {
    const response = await fetch('/api/catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'reportType', data: newType }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el tipo de informe.');
    setReportTypes((prev) => [...prev, payload.data]);
    showToast(`Nuevo tipo de informe "${newType.code} - ${newType.name}" agregado.`, 'success');
  };

  const handleAddContact = async (newContact: Contact) => {
    const response = await fetch('/api/catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'contact', data: newContact }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el contacto.');
    setContacts((prev) => [...prev, payload.data]);
    showToast(`Contacto "${newContact.name}" registrado en la lista maestra.`, 'success');
  };

  const handleUpdateContact = async (
    contactId: string,
    updates: Partial<Pick<Contact, 'name' | 'email' | 'role' | 'company' | 'phone' | 'active'>>,
  ) => {
    const response = await fetch('/api/catalogs', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'contact', contactId: Number(contactId), data: updates }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el contacto.');
    setContacts((prev) => prev.map((c) => (c.id === contactId ? { ...c, ...payload.data, id: String(payload.data.id) } : c)));
    showToast('Contacto actualizado.', 'success');
  };

  const handleDeleteContact = async (contactId: string) => {
    const response = await fetch(`/api/catalogs?kind=contact&id=${Number(contactId)}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el contacto.');
    setContacts((prev) => prev.filter((c) => c.id !== contactId));
    showToast('Contacto eliminado.', 'success');
  };

  const handleAddReportTypeStep = async (step: { typeId: string; projectId?: string | null; name: string; emailSubject: string; isFinal: boolean; requiresReview: boolean; contactIds: string[]; principalContactId?: string | null; diaInicio?: number; diaLimite?: number; palabrasClave?: string }) => {
    const response = await fetch('/api/catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'reportTypeStep', data: step }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar el paso.');
    setReportTypeSteps((prev) => [...prev, payload.data]);
    showToast(`Paso "${step.name}" agregado al flujo.`, 'success');
  };

  const handleEditReportTypeStep = async (stepId: string, step: { name: string; emailSubject: string; isFinal: boolean; requiresReview: boolean; contactIds: string[]; principalContactId?: string | null; diaInicio?: number | null; diaLimite?: number | null; palabrasClave?: string | null }) => {
    const response = await fetch('/api/catalogs', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'reportTypeStep', stepId: Number(stepId), data: step, contactIds: step.contactIds, principalContactId: step.principalContactId ?? null }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible editar el paso.');
    setReportTypeSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, ...payload.data } : s)));
    showToast(`Paso "${step.name}" actualizado.`, 'success');
  };

  const handleAddAreaConsolida = async (name: string) => {
    try {
      const response = await fetch('/api/catalogs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'areaConsolida', data: { name } }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible agregar el área.');
      setAreasConsolida((prev) => [...prev, payload.data].sort((a, b) => a.name.localeCompare(b.name)));
      showToast(`Área "${name}" agregada.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible agregar el área.', 'info');
      throw error;
    }
  };

  const handleDeleteAreaConsolida = async (areaId: string) => {
    try {
      const response = await fetch(`/api/catalogs?kind=areaConsolida&id=${encodeURIComponent(areaId)}`, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el área.');
      setAreasConsolida((prev) => prev.filter((a) => a.id !== areaId));
      showToast('Área eliminada.', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible eliminar el área.', 'info');
    }
  };

  const handleUpdateAreaConsolida = async (areaId: string, name: string) => {
    const response = await fetch('/api/catalogs', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'areaConsolida', areaId: Number(areaId), data: { name } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el área.');
    setAreasConsolida((prev) => prev.map((a) => (a.id === areaId ? payload.data : a)).sort((a, b) => a.name.localeCompare(b.name)));
    showToast('Área actualizada.', 'success');
  };

  const handleUpdateReportType = async (typeId: string, updates: Partial<Pick<ReportType, 'code' | 'name' | 'periodicity' | 'description' | 'active'>>) => {
    const response = await fetch('/api/catalogs', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'reportType', typeId: Number(typeId), data: updates }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el tipo de informe.');
    setReportTypes((prev) => prev.map((t) => (t.id === typeId ? { ...t, ...payload.data, id: String(payload.data.id) } : t)));
    showToast('Tipo de informe actualizado.', 'success');
  };

  const handleDeleteReportType = async (typeId: string) => {
    const response = await fetch(`/api/catalogs?kind=reportType&id=${Number(typeId)}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el tipo de informe.');
    setReportTypes((prev) => prev.filter((t) => t.id !== typeId));
    showToast('Tipo de informe eliminado.', 'success');
  };

  const handleAddCompany = async (name: string, code: string) => {
    try {
      const response = await fetch('/api/catalogs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'company', data: { name, code } }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible agregar la empresa.');
      setEmpresas((prev) => [...prev, payload.data].sort((a, b) => a.name.localeCompare(b.name)));
      showToast(`Empresa "${name}" agregada.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible agregar la empresa.', 'info');
      throw error;
    }
  };

  const handleUpdateCompany = async (companyId: string, updates: { name: string; code?: string }) => {
    try {
      const response = await fetch('/api/catalogs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'company', companyId: Number(companyId), data: updates }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar la empresa.');
      setEmpresas((prev) => prev.map((e) => (e.id === companyId ? payload.data : e)).sort((a, b) => a.name.localeCompare(b.name)));
      showToast('Empresa actualizada.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar la empresa.', 'info');
      throw error;
    }
  };

  const handleDeleteCompany = async (companyId: string) => {
    try {
      const response = await fetch(`/api/catalogs?kind=company&id=${Number(companyId)}`, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar la empresa.');
      setEmpresas((prev) => prev.filter((e) => e.id !== companyId));
      showToast('Empresa eliminada.', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible eliminar la empresa.', 'info');
    }
  };

  const handleAddRole = async (name: string) => {
    try {
      const response = await fetch('/api/catalogs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'role', data: { name } }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible agregar el rol.');
      setRoles((prev) => [...prev, payload.data].sort((a, b) => a.name.localeCompare(b.name)));
      showToast(`Rol "${name}" agregado.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible agregar el rol.', 'info');
      throw error;
    }
  };

  const handleUpdateRole = async (roleId: string, name: string) => {
    try {
      const response = await fetch('/api/catalogs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'role', roleId: Number(roleId), data: { name } }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el rol.');
      setRoles((prev) => prev.map((r) => (r.id === roleId ? payload.data : r)).sort((a, b) => a.name.localeCompare(b.name)));
      showToast('Rol actualizado.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible actualizar el rol.', 'info');
      throw error;
    }
  };

  const handleDeleteRole = async (roleId: string) => {
    try {
      const response = await fetch(`/api/catalogs?kind=role&id=${Number(roleId)}`, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el rol.');
      setRoles((prev) => prev.filter((r) => r.id !== roleId));
      showToast('Rol eliminado.', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible eliminar el rol.', 'info');
    }
  };

  const handleSavePeticionesConfig = async (driveRootFolderUrl: string) => {
    const response = await fetch('/api/catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'peticionesConfig', data: { driveRootFolderUrl } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible guardar la carpeta de Drive.');
    setPeticionesConfig(payload.data);
    showToast('Carpeta raíz de Drive para Peticiones configurada.', 'success');
  };

  const handleDeleteReportTypeStep = async (stepId: string) => {
    try {
      const response = await fetch(`/api/catalogs?stepId=${encodeURIComponent(stepId)}`, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible eliminar el paso.');
      setReportTypeSteps((prev) => prev.filter((s) => s.id !== stepId));
      showToast('Paso eliminado del flujo.', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible eliminar el paso.', 'info');
    }
  };

  const handleMoveReportTypeStep = async (stepId: string, direction: 'up' | 'down') => {
    try {
      const response = await fetch('/api/catalogs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'reportTypeStepOrder', stepId: Number(stepId), direction }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible reordenar el paso.');
      const updatedSteps: ReportTypeStep[] = payload.data;
      setReportTypeSteps((prev) => {
        const typeId = updatedSteps[0]?.typeId;
        const projectId = updatedSteps[0]?.projectId ?? null;
        const others = prev.filter((s) => !(s.typeId === typeId && (s.projectId ?? null) === projectId));
        return [...others, ...updatedSteps];
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible reordenar el paso.', 'info');
    }
  };

  const handleAddAuthorizedUser = async (email: string, name: string) => {
    const response = await fetch('/api/catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'authorizedUser', data: { email, name } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible agregar el usuario.');
    setAuthorizedUsers((prev) => [...prev.filter((u) => u.email !== payload.data.email), { ...payload.data, projectIds: null }]);
    showToast(`Usuario "${email}" autorizado.`, 'success');
  };

  const handleRemoveAuthorizedUser = async (email: string) => {
    try {
      const response = await fetch(`/api/catalogs?kind=authorizedUser&email=${encodeURIComponent(email)}`, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible quitar el usuario.');
      setAuthorizedUsers((prev) => prev.filter((u) => u.email !== email));
      showToast('Usuario removido de la lista autorizada.', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No fue posible quitar el usuario.', 'info');
    }
  };

  const handleUpdateAuthorizedUser = async (
    email: string,
    updates: { name?: string; active?: boolean; isAdmin?: boolean; permissions?: Record<string, string>; projectIds?: string[] | null; newEmail?: string }
  ) => {
    const response = await fetch('/api/catalogs', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'authorizedUser', email, ...updates }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el usuario.');
    const updated = {
      ...payload.data,
      projectIds: Array.isArray(payload.data.projectIds) ? payload.data.projectIds.map(String) : null,
    };
    setAuthorizedUsers((prev) => prev.map((u) => (u.email === email ? updated : u)));
    showToast(`Usuario "${email}" actualizado.`, 'success');
  };

  const handleSendTestEmail = async (email: string) => {
    const response = await fetch('/api/catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'testAuthorizedUserEmail', data: { email } }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible enviar el correo de prueba.');
    try {
      const catalogsResponse = await fetch('/api/catalogs');
      const catalogsPayload = await catalogsResponse.json();
      if (catalogsResponse.ok) setEmailLog(catalogsPayload.data.emailLog || []);
    } catch {
      // No crítico.
    }
  };

  const handleUpdateSweep = async (kind: string, updates: { active?: boolean; frequencyMinutes?: number; scheduledTimes?: string[] }) => {
    const response = await fetch('/api/catalogs', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'sweepConfig', sweepKind: kind, ...updates }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.errors?.[0] || 'No fue posible actualizar el barrido.');
    setSweeps((prev) => prev.map((s) => (s.kind === kind ? payload.data : s)));
    showToast(`"${payload.data.label}" actualizado.`, 'success');
  };

  const handleTriggerSweep = async (kind: string): Promise<Record<string, unknown>> => {
    const response = await fetch('/api/catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'triggerSweep', data: { sweepKind: kind } }),
    });
    let payload: any = null;
    try {
      payload = await response.json();
    } catch {
      throw new Error(`El servidor respondió con estado ${response.status} sin un cuerpo válido (posible timeout).`);
    }
    if (!response.ok) throw new Error(payload?.errors?.[0] || `El barrido falló (estado ${response.status}).`);
    if (payload.data.config) {
      setSweeps((prev) => prev.map((s) => (s.kind === kind ? payload.data.config : s)));
    }
    // Un barrido puede haber enviado correos nuevos -- refresca el
    // historial para que se vean sin tener que recargar la página.
    try {
      const catalogsResponse = await fetch('/api/catalogs');
      const catalogsPayload = await catalogsResponse.json();
      if (catalogsResponse.ok) setEmailLog(catalogsPayload.data.emailLog || []);
    } catch {
      // No crítico -- el historial se refresca solo en el próximo recargue.
    }
    showToast('Barrido ejecutado manualmente.', 'success');
    return payload.data.result || {};
  };

  const activeReportForModal = reports.find((r) => r.id === selectedReportId);

  // Primera pantalla tras el login: elegir a qué sistema entrar
  // (Geo-Campo/Informes/Configuración). "Informes" entra al shell operativo
  // de siempre; "Configuración" entra a su espacio propio, separado de
  // Informes (ver ConfigSpace) -- ninguno de los dos necesita todavía un
  // proyecto elegido, eso lo decide el siguiente gate más abajo.
  if (space === 'hub') {
    return (
      <HomeHubView
        onEnterReports={() => setSpace('informes')}
        canOpenInformes={canOpenInformes}
        canOpenSettings={canOpenSettings}
        canOpenContratacion={canView('contratacion')}
        canOpenGeoCampo={canView('geocampo')}
        onLogout={logout}
      />
    );
  }

  if (space === 'contratacion') {
    return (
      <ContratacionSpace
        projects={projects}
        enabledProjectIds={contratacionProjectIds}
        isLoading={isLoadingWorkspace}
        error={workspaceError}
        onGoHome={() => { setSpace('hub'); navigate('/dashboard'); }}
      />
    );
  }

  // Configuración es su propio espacio completo (no el shell de Informes
  // con otro sidebar) -- no necesita proyecto elegido, así que se resuelve
  // antes del gate del selector de proyecto de abajo.
  if (space === 'config') {
    return (
      <ConfigSpace
        activeModule={activeModule}
        onSelectModule={goToModule}
        onGoHome={() => { setSpace('hub'); navigate('/dashboard'); }}
        geoCampoSection={geoCampoSection}
        onSelectGeoCampoSection={setGeoCampoSection}
        canViewModule={canViewModule}
      >
        {isLoadingWorkspace && (
          <div className="mx-auto max-w-7xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-teal-600" />
            <p className="text-sm font-semibold text-slate-800">Cargando espacio de trabajo</p>
            <p className="mt-1 text-xs text-slate-500">Conectando proyectos y catálogos con Neon.</p>
          </div>
        )}
        {!isLoadingWorkspace && workspaceError && (
          <div className="mx-auto max-w-7xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
            <p className="text-sm font-semibold text-rose-900">No se pudo cargar la información</p>
            <p className="mt-1 text-xs text-rose-700">{workspaceError}</p>
          </div>
        )}

        {!isLoadingWorkspace && !workspaceError && activeModule === 'lists' && (
          <MasterListsView
            reportTypes={reportTypes}
            contacts={contacts}
            reportTypeSteps={reportTypeSteps}
            projects={projects}
            currentProjectId={currentProjectId}
            onUpdateProjectApplicableTypes={handleUpdateProjectApplicableTypes}
            onCreateProject={handleCreateProject}
            onAddReportType={handleAddReportType}
            onAddContact={handleAddContact}
            onUpdateContact={handleUpdateContact}
            onDeleteContact={handleDeleteContact}
            onAddReportTypeStep={handleAddReportTypeStep}
            onEditReportTypeStep={handleEditReportTypeStep}
            onDeleteReportTypeStep={handleDeleteReportTypeStep}
            onMoveReportTypeStep={handleMoveReportTypeStep}
            areasConsolida={areasConsolida}
            onAddAreaConsolida={handleAddAreaConsolida}
            onUpdateAreaConsolida={handleUpdateAreaConsolida}
            onDeleteAreaConsolida={handleDeleteAreaConsolida}
            onUpdateReportType={handleUpdateReportType}
            onDeleteReportType={handleDeleteReportType}
            empresas={empresas}
            onAddCompany={handleAddCompany}
            onUpdateCompany={handleUpdateCompany}
            onDeleteCompany={handleDeleteCompany}
            roles={roles}
            onAddRole={handleAddRole}
            onUpdateRole={handleUpdateRole}
            onDeleteRole={handleDeleteRole}
          />
        )}

        {!isLoadingWorkspace && !workspaceError && activeModule === 'drive_links' && <DriveLinksView />}

        {!isLoadingWorkspace && !workspaceError && activeModule === 'users' && user.isAdmin && (
          <UsersManagementView
            users={authorizedUsers}
            currentUserEmail={user.email}
            projects={projects.map((p) => ({ id: p.id, name: p.name }))}
            onAddUser={handleAddAuthorizedUser}
            onUpdateUser={handleUpdateAuthorizedUser}
            onRemoveUser={handleRemoveAuthorizedUser}
            onSendTestEmail={handleSendTestEmail}
            sweeps={sweeps}
            onUpdateSweep={handleUpdateSweep}
            onTriggerSweep={handleTriggerSweep}
            emailLog={emailLog}
          />
        )}

        {!isLoadingWorkspace && !workspaceError && activeModule === 'file_cleaner' && <FileCleanerView />}

        {!isLoadingWorkspace && !workspaceError && activeModule === 'performance' && user.isAdmin && <PerformanceView />}
      </ConfigSpace>
    );
  }

  // Remasterización: hasta elegir un proyecto, toda la app queda en espera
  // -- se muestra el selector de tarjetas en vez del shell normal (sin
  // sidebar/header, es su propia pantalla completa).
  if (!isLoadingWorkspace && !workspaceError && !currentProjectId) {
    return <ProjectPickerView projects={projects} onSelectProject={selectProject} onLogout={logout} />;
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex font-sans antialiased">
      {/* Sidebar Navigation */}
      <Sidebar
        activeModule={activeModule}
        onSelectModule={(mod) => {
          goToModule(mod);
          if (mod === 'reports') {
            setReportsFilterStatus('all');
          }
        }}
        pendingReportsCount={pendingReportsCount}
        urgentReportsCount={urgentReportsCount}
        activeAlertsCount={activeAlertsCount}
        currentProject={currentProject}
        currentProjectId={currentProjectId}
        projects={projects}
        reports={reports}
        isCurrentProjectSuspended={isCurrentProjectSuspended}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        onGoHome={() => { setSpace('hub'); navigate('/dashboard'); }}
      />

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-x-hidden">
        {/* Header Bar with Project Selector, Search and Notification Center */}
        <Header
          currentProject={currentProject}
          projects={projects}
          onSelectProject={handleSelectProjectFromHeader}
          onViewAllProjects={clearCurrentProject}
          notifications={notifications}
          onMarkNotificationAsRead={handleMarkNotificationAsRead}
          onClearAllNotifications={handleClearAllNotifications}
          onNavigateToReport={handleNavigateToReport}
          onOpenNewReport={() => handleOpenNewReport(currentProjectId)}
          onOpenSearch={() => setIsSearchOpen(true)}
          isCurrentProjectSuspended={isCurrentProjectSuspended}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
        />

        {/* Dynamic Main Content Container */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
          {isLoadingWorkspace && (
            <div className="mx-auto max-w-7xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-teal-600" />
              <p className="text-sm font-semibold text-slate-800">Cargando espacio de trabajo</p>
              <p className="mt-1 text-xs text-slate-500">Conectando proyectos y catálogos con Neon.</p>
            </div>
          )}
          {!isLoadingWorkspace && workspaceError && (
            <div className="mx-auto max-w-7xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
              <p className="text-sm font-semibold text-rose-900">No se pudo cargar la información</p>
              <p className="mt-1 text-xs text-rose-700">{workspaceError}</p>
            </div>
          )}

          {/* M01: Dashboard */}
          {!isLoadingWorkspace && !workspaceError && activeModule === 'dashboard' && (
            <DashboardView
              projects={currentProject ? [currentProject] : []}
              reports={reports}
              currentProjectId={currentProjectId}
              onSelectProjectDetail={handleSelectProjectDetail}
              onSelectReportDetail={handleNavigateToReport}
              onOpenNewReport={() => handleOpenNewReport(currentProjectId)}
              onViewAllReports={handleViewAllReports}
              onOpenSeguimiento={() => goToModule('seguimiento')}
              isCurrentProjectSuspended={isCurrentProjectSuspended}
            />
          )}

          {/* M02: Listado de Informes */}
          {!isLoadingWorkspace && !workspaceError && activeModule === 'reports' && (
            <ReportsListView
              reports={reports}
              projects={projects}
              reportTypes={reportTypes}
              contacts={contacts}
              reportTypeSteps={reportTypeSteps}
              alerts={alerts}
              onSelectReport={handleNavigateToReport}
              onOpenNewReport={() => handleOpenNewReport(currentProjectId)}
              onReportsImported={handleRefetchReports}
              initialFilterStatus={reportsFilterStatus}
              expectedTotalReports={currentProjectExpectedMonths}
              isCurrentProjectSuspended={isCurrentProjectSuspended}
            />
          )}

          {/* M03: Nuevo Informe Wizard */}
          {!isLoadingWorkspace && !workspaceError && activeModule === 'new_report' && (
            <NewReportWizard
              projects={projects}
              reportTypes={reportTypes}
              reportTypeSteps={reportTypeSteps}
              preselectedProjectId={currentProjectId}
              onCancel={() => goToModule('reports')}
              onSubmitReport={handleSubmitNewReport}
            />
          )}

          {/* M05: Proyectos (cartera completa -- solo administradores) */}
          {!isLoadingWorkspace && !workspaceError && activeModule === 'projects' && user.isAdmin && (
            <ProjectsListView
              projects={projects}
              reports={reports}
              reportTypes={reportTypes}
              onSelectProject={handleSelectProjectDetail}
              onOpenNewReportForProject={handleOpenNewReport}
              onCreateProject={handleCreateProject}
            />
          )}

          {/* M06: Detalle de Proyecto (Rediseño de la pantalla analizada) */}
          {!isLoadingWorkspace && !workspaceError && activeModule === 'project_detail' && !currentProject && (
            <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-800">Selecciona un proyecto primero</p>
              <p className="mt-1 text-xs text-slate-500">Elige un proyecto desde la Cartera de Proyectos para ver su detalle.</p>
              <button
                type="button"
                onClick={goBackFromProjectDetail}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-teal-800"
              >
                {user.isAdmin ? 'Ir a Proyectos' : 'Ir al Dashboard'}
              </button>
            </div>
          )}
          {!isLoadingWorkspace && !workspaceError && activeModule === 'project_detail' && currentProject && (
            <ProjectDetailView
              project={currentProject}
              reports={reports}
              reportTypes={reportTypes}
              alerts={alerts}
              contacts={contacts}
              onBackToProjects={goBackFromProjectDetail}
              onOpenNewReport={handleOpenNewReport}
              onSelectReport={handleNavigateToReport}
              onToggleProjectAutoAlerts={handleToggleProjectAutoAlerts}
              onToggleProjectActive={handleToggleProjectActive}
              isContratacionActive={Boolean(contratacionProjectIds?.includes(currentProject.id))}
              onToggleProjectContratacion={handleToggleProjectContratacion}
              onUpdateProjectApplicableTypes={handleUpdateProjectApplicableTypes}
              onUpdateProjectVigencia={handleUpdateProjectVigencia}
              onUpdateProjectInfo={handleUpdateProjectInfo}
              onToggleAlertRuleActive={handleToggleAlertActive}
              onAddNewAlertRule={handleAddNewAlert}
              onViewAllReports={() => handleViewAllReports()}
              modificatorios={currentProjectModificatorios}
              onCreateModificatorio={handleCreateModificatorio}
              onUpdateModificatorio={handleUpdateModificatorio}
              onDeleteModificatorio={handleDeleteModificatorio}
              valorPartes={currentProjectValorPartes}
              onCreateValorParte={handleCreateValorParte}
              onUpdateValorParte={handleUpdateValorParte}
              onDeleteValorParte={handleDeleteValorParte}
              aportantes={currentProjectAportantes}
              onCreateAportante={handleCreateAportante}
              onUpdateAportante={handleUpdateAportante}
              onDeleteAportante={handleDeleteAportante}
              convenios={currentProjectConvenios}
              onCreateConvenio={handleCreateConvenio}
              onUpdateConvenio={handleUpdateConvenio}
              onDeleteConvenio={handleDeleteConvenio}
              convenioParticipantes={currentProjectConvenioParticipantes}
              onCreateConvenioParticipante={handleCreateConvenioParticipante}
              onUpdateConvenioParticipante={handleUpdateConvenioParticipante}
              onDeleteConvenioParticipante={handleDeleteConvenioParticipante}
              enlaces={currentProjectEnlaces}
              onCreateEnlace={handleCreateEnlace}
              onUpdateEnlace={handleUpdateEnlace}
              onDeleteEnlace={handleDeleteEnlace}
              contratos={currentProjectContratos}
              onCreateContrato={handleCreateContrato}
              onUpdateContrato={handleUpdateContrato}
              onDeleteContrato={handleDeleteContrato}
            />
          )}

          {/* M07: Alertas */}
          {!isLoadingWorkspace && !workspaceError && activeModule === 'alerts' && (
            <AlertsView
              alerts={alerts}
              projects={projects}
              currentProjectId={currentProjectId}
              contacts={contacts}
              onToggleAlertActive={handleToggleAlertActive}
              onAddNewAlert={handleAddNewAlert}
              onUpdateAlert={handleUpdateAlert}
              onDeleteAlert={handleDeleteAlert}
              onSimulateTrigger={handleSimulateAlertTrigger}
            />
          )}

          {!isLoadingWorkspace && !workspaceError && activeModule === 'seguimiento' && (
            <SeguimientoModule currentProjectId={currentProjectId} />
          )}

          {!isLoadingWorkspace && !workspaceError && activeModule === 'peticiones' && (
            <PeticionesView
              contacts={contacts}
              empresas={empresas}
              areasConsolida={areasConsolida}
              projects={projects}
              currentProjectId={currentProjectId}
              peticionesConfig={peticionesConfig}
              onSavePeticionesConfig={handleSavePeticionesConfig}
            />
          )}

        </main>
      </div>

      {/* Búsqueda global (⌘K / Ctrl+K) */}
      <SearchCommandModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        reports={reports}
        projects={projects}
        onSelectReport={handleNavigateToReport}
        onSelectProject={handleSelectProjectDetail}
      />

      {/* M04: Detalle de Informe Modal / Drawer */}
      {activeReportForModal && (
        <ReportDetailModal
          report={activeReportForModal}
          contacts={contacts}
          alerts={alerts}
          reportTypeSteps={reportTypeSteps}
          onClose={() => setSelectedReportId(null)}
          onUpdateStatus={handleUpdateReportStatus}
          onSetCurrentStep={handleSetCurrentStep}
          onUndoStep={handleUndoStep}
          onAddAttachment={handleAddReportAttachment}
          onAdvanceStep={handleAdvanceReportStep}
          onSearchCandidateEmails={handleSearchCandidateEmails}
          onConfirmCandidateEmail={handleConfirmCandidateEmail}
          onDismissCandidateEmail={handleDismissCandidateEmail}
          onSearchStageCandidateEmails={handleSearchStageCandidateEmails}
          onAttachStageEmail={handleAttachStageEmail}
          onEditReport={handleEditReport}
          onEditReportStage={handleEditReportStage}
          onDeleteReportStageProgress={handleDeleteReportStageProgress}
          onDeleteReport={handleDeleteReport}
          onToggleContactAlarm={handleToggleContactAlarm}
          onSetPrimaryContact={handleSetPrimaryContact}
          onSimulateTrigger={handleSimulateAlertTrigger}
        />
      )}

      {/* Toast Notification Banner */}
      {toastMessage && (
        <div
          id="app-toast-feedback"
          className={`fixed bottom-5 right-5 z-70 px-4 py-3 rounded-xl shadow-xl border flex items-center gap-2.5 text-xs font-semibold animate-in slide-in-from-bottom-3 duration-200 ${
            toastMessage.type === 'success'
              ? 'bg-slate-900 text-white border-slate-800'
              : 'bg-indigo-900 text-white border-indigo-700'
          }`}
        >
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-indigo-300 shrink-0" />
          )}
          <span>{toastMessage.text}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="ml-2 text-slate-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
