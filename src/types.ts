export type ReportStatus =
  | 'Pendientes Evidencias'
  | 'Informe en Elaboración'
  | 'Entregado a Of. Proyectos'
  | 'Enviado';

export type SemaforoStatus = 'vencido' | 'proximo' | 'en_tiempo' | 'no_aplica';

export interface ReportType {
  id: string;
  code: string;
  name: string;
  periodicity: 'Mensual' | 'Bimestral' | 'Trimestral' | 'Semestral' | 'Anual' | 'Único';
  description: string;
  active: boolean;
}

export interface ReportTypeStep {
  id: string;
  typeId: string;
  // null = plantilla general (aplica a todos los proyectos de este tipo de
  // informe); un id = flujo propio de ese proyecto únicamente.
  projectId: string | null;
  order: number;
  name: string;
  emailSubject: string;
  isFinal: boolean;
  // Si es TRUE, este paso no avanza solo por detección de correo ni por
  // cualquier persona con edición en Informes -- requiere que el
  // responsable Principal (o un admin) dé visto bueno u observación.
  requiresReview: boolean;
  contactIds: string[];
  // Cuál de los contactIds es el responsable principal de este paso -- se
  // vuelve el principal del informe cuando los responsables se calculan
  // solos, y recibe copia (CC) de los correos de recordatorio.
  principalContactId?: string | null;
  // Día del mes en que inicia esta etapa (solo aplica al primer paso; los
  // siguientes inician con la fecha real de la entrega anterior) y día del
  // mes límite para completarla. Ambos opcionales.
  diaInicio?: number | null;
  diaLimite?: number | null;
  // Palabras clave opcionales (separadas por coma) que se suman al asunto
  // en la búsqueda en Gmail, para no depender solo del asunto exacto.
  palabrasClave?: string | null;
}

export interface ReportStageInstance {
  stepId: string;
  stepName: string;
  order: number;
  startDate: string | null;
  dueDate: string | null;
  status: string;
  receivedAt: string | null;
  fromEmail: string | null;
  emailLink: string | null;
}

export interface Contact {
  id: string;
  name: string;
  email: string;
  role: string;
  company: string;
  phone?: string;
  hasNotificationAlarm: boolean;
  active: boolean;
}

export interface Project {
  id: string;
  name: string;
  bpin: string;
  company: string;
  generalStatus: 'En Ejecución' | 'En Inicio' | 'En Cierre' | 'Suspendido';
  autoAlertsEnabled: boolean;
  applicableTypeIds: string[]; // empty means all available allowed
  startDate: string;
  endDate: string;
  budget?: string;
  active: boolean;
  objetivoGeneral: string | null;
  municipios: string | null;
  supervisor: string | null;
  valorInicial: number | null;
}

export interface ScheduledAlert {
  id: string;
  projectId?: string;
  projectName?: string;
  reportId?: string;
  stepId?: string;
  name: string;
  schedule: string; // e.g. "5 días antes del vencimiento", "Semanal Lunes"
  time: string; // e.g. "08:00 AM"
  type: 'Preventiva' | 'Vencimiento' | 'Seguimiento' | 'Confirmación';
  recipientIds: string[];
  active: boolean;
  nextExecution: string;
  // Solo para alertas automáticas ligadas a un paso de flujo (reportId +
  // stepId): el asunto que la automatización de detección de entregas busca
  // en Gmail, y los correos desde los que debe llegar.
  emailSubjectBase?: string | null;
  expectedEmailSubject?: string | null;
  expectedFromEmails?: string[];
}

export interface StatusTransition {
  status: ReportStatus;
  date: string;
  userName: string;
  comment: string;
  emailLink?: string | null;
}

export interface ReportAttachment {
  id: string;
  name: string;
  driveUrl: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface Report {
  id: string;
  consecutive: string; // e.g. "INF-2026-001"
  projectId: string;
  projectName: string;
  projectBpin: string;
  typeId: string;
  typeName: string;
  month: string;
  year: number;
  dueDate: string; // YYYY-MM-DD
  status: ReportStatus;
  contactIds: string[];
  primaryContactId: string;
  observations: string;
  history: StatusTransition[];
  attachments: ReportAttachment[];
  alertRulesCount: number;
  createdAt: string;
  currentStepId?: string;
  currentStepName?: string;
  currentStepIsFinal?: boolean;
  currentStepEmailSubject?: string;
  isWorkflowCompleted?: boolean;
  // Seguimiento histórico adicional (principalmente para informes
  // cargados masivamente): quién revisó y las fechas REALES de entrega y
  // revisión, distintas de la fecha límite contractual.
  revisorNombre?: string | null;
  fechaEntregaReal?: string | null;
  fechaRevision?: string | null;
  stageInstances?: ReportStageInstance[];
}

export interface SystemNotification {
  id: string;
  title: string;
  message: string;
  severity: 'critical' | 'warning' | 'info' | 'success';
  timestamp: string;
  read: boolean;
  relatedReportId?: string;
  relatedProjectId?: string;
}

export interface DriveLinks {
  sourceUrl: string;
  destinationUrl: string;
  updatedAt?: string;
}

export type ActiveModule =
  | 'dashboard'
  | 'reports'
  | 'new_report'
  | 'projects'
  | 'project_detail'
  | 'alerts'
  | 'lists'
  | 'drive_links'
  | 'seguimiento'
  | 'peticiones'
  | 'users'
  | 'file_cleaner'
  | 'performance'
  | 'contratacion'
  // Panel de entrada del espacio de Configuración (ver ConfigOverview) --
  // no es una vista de datos como las demás, solo el landing con las dos
  // zonas (Seguimiento de Informes / GeoCampo) desde donde se entra a cada
  // una. Vive en /configuracion.
  | 'config_home';

export interface PeticionResponsable {
  id: string;
  name: string;
  email: string;
}

export interface PeticionProyecto {
  id: string;
  name: string;
}

export interface Empresa {
  id: string;
  name: string;
  code: string;
}

export interface Rol {
  id: string;
  name: string;
  active: boolean;
}

export interface AreaConsolida {
  id: string;
  name: string;
}

export interface Peticion {
  id: string;
  radicado: string;
  empresaId: string | null;
  empresaName: string;
  fechaRadicacion: string | null;
  peticionario: string;
  asunto: string;
  areaConsolida: string;
  correoPersonaAsignada: string;
  areasIntervienen: string;
  plazoRespuesta: number | null;
  fechaPlazoRespuesta: string | null;
  fechaRadicadoRespuesta: string | null;
  observaciones: string;
  driveFolderUrl: string | null;
  documentoPeticionNombre: string | null;
  documentoPeticionUrl: string | null;
  documentoRespuestaNombre: string | null;
  documentoRespuestaUrl: string | null;
  responsables: PeticionResponsable[];
  proyectos: PeticionProyecto[];
  createdAt: string;
}

export interface PeticionesConfig {
  driveRootFolderId: string | null;
  driveRootFolderUrl: string | null;
}

// Correo "parecido" que la búsqueda de respaldo ofrece cuando el asunto
// exacto esperado no calzó con nada -- queda en manos de la persona
// confirmar si alguno de estos sí corresponde a la entrega real.
export interface EmailCandidate {
  messageId: string;
  subject: string;
  from: string;
  receivedAt: string | null;
  snippet: string;
}

// Archivo que acompaña la observación de una devolución -- se manda directo
// como adjunto del correo (no se sube a Drive), para mostrar visualmente
// qué quedó mal (captura de pantalla, el documento marcado, etc.).
export interface ReturnAttachmentInput {
  filename: string;
  mimeType: string;
  contentBase64: string;
}

// Quién financia el precio total del contrato y cuánto aporta cada uno (ej.
// Gobernación, Cooperación Internacional, Contrapartida) -- distinto de
// Partes del Valor (que reparte el valor en el tiempo como desembolsos);
// esto reparte el valor por fuente de financiación.
export interface Aportante {
  id: string;
  proyectoId: string;
  nombre: string;
  monto: number;
}

// Un proyecto puede tener N convenios (ej. Convenio 1, Convenio de
// Cofinanciación, etc.), cada uno con su propia lista de participantes.
export interface Convenio {
  id: string;
  proyectoId: string;
  numero: string;
  nombre: string | null;
}

// Entidades que participan de un convenio (ej. Ejecutor, Cofinanciador,
// Supervisor, Beneficiario) -- distinto de Aportantes, que reparte el valor
// del proyecto completo; esto es el listado de quién hace parte de CADA convenio.
export interface ConvenioParticipante {
  id: string;
  convenioId: string;
  nombre: string;
  rol: string | null;
  valor: number | null;
}

// Links sueltos de un proyecto (carpeta de Drive, documento, acceso
// directo a un sistema externo, etc.) -- distinto de los adjuntos de un
// Informe puntual (ReportAttachment): esto vive a nivel del proyecto
// completo, visible desde su Información General.
export interface ProjectEnlace {
  id: string;
  proyectoId: string;
  nombre: string;
  url: string;
}

// Un proyecto puede tener N contratos (ej. Contrato principal, Otrosí,
// Contrato de interventoría) -- a diferencia de Convenio (que tiene una
// lista abierta de participantes), un contrato solo tiene un contratante,
// un contratista y un valor fijo.
export interface Contrato {
  id: string;
  proyectoId: string;
  numero: string;
  nombre: string | null;
  contratante: string | null;
  contratista: string | null;
  valor: number | null;
}

// Subdivisión manual del Valor del Proyecto en N partes por monto (plan de
// desembolsos) -- independiente de los Informes de tipo "Desembolso", que
// son radicados reales; esto es la planeación de cómo se reparte la plata.
export interface ValorParte {
  id: string;
  proyectoId: string;
  numero: string;
  concepto: string | null;
  monto: number;
  // Porcentaje (0-100) que esta parte representa sobre el Valor Actual del
  // proyecto -- se muestra junto al monto; la suma de porcentajes de todas
  // las partes de un proyecto debería llegar a 100 de forma continua (sin
  // huecos ni traslapes).
  porcentaje: number | null;
  fechaEstimada: string | null;
  estado: 'Pendiente' | 'Pagado';
}
