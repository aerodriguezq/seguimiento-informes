import React, { useState } from 'react';
import {
  ShieldCheck, Plus, Trash2, Save, UserCog, ChevronDown, ChevronRight, ShieldAlert, Users as UsersIcon, RadioTower, Play, AlertTriangle, CheckCircle2,
  PauseCircle, Send, X, MapPin, FileBarChart2, UserCheck, Settings, type LucideIcon,
} from 'lucide-react';
import { ListaDesplegable } from '../common/ListaDesplegable';
import type { PermissionModule, PermissionLevel } from '../../auth/AuthContext';

export interface AuthorizedUser {
  email: string;
  name: string | null;
  isAdmin: boolean;
  active: boolean;
  permissions: Partial<Record<PermissionModule, PermissionLevel>>;
  // null = acceso a todos los proyectos; array = restringido a esos ids.
  projectIds: string[] | null;
}

export interface SweepConfig {
  kind: string;
  label: string;
  active: boolean;
  frequencyMinutes: number;
  scheduledTimes: string[];
  lastRunAt: string | null;
  lastRunSuccess: boolean | null;
  lastRunResult: Record<string, unknown> | null;
}

export interface EmailLogEntry {
  id: string;
  sentAt: string;
  to: string[];
  cc: string[] | null;
  subject: string;
  kind: string;
  success: boolean;
  errorMessage: string | null;
  gmailMessageId: string | null;
  confirmed: boolean | null;
  reportId: string | null;
  reportConsecutive: string | null;
  alertId: string | null;
  peticionId: string | null;
  peticionRadicado: string | null;
}

interface UsersManagementViewProps {
  users: AuthorizedUser[];
  currentUserEmail: string;
  projects: { id: string; name: string }[];
  onAddUser: (email: string, name: string) => Promise<void>;
  onUpdateUser: (email: string, updates: Partial<Pick<AuthorizedUser, 'name' | 'active' | 'isAdmin' | 'permissions' | 'projectIds'>> & { newEmail?: string }) => Promise<void>;
  onRemoveUser: (email: string) => Promise<void>;
  onSendTestEmail: (email: string) => Promise<void>;
  sweeps: SweepConfig[];
  onUpdateSweep: (kind: string, updates: { active?: boolean; frequencyMinutes?: number; scheduledTimes?: string[] }) => Promise<void>;
  onTriggerSweep: (kind: string) => Promise<Record<string, unknown>>;
  emailLog: EmailLogEntry[];
}

// defaultLevel: con qué nivel arranca un usuario no-admin si nunca se le ha
// tocado el permiso de ese módulo. Los módulos históricos quedan en 'edit'
// (comportamiento ya existente); cualquier módulo NUEVO debe agregarse con
// defaultLevel: 'none' -- solo admins lo ven hasta activarlo aquí por usuario.
const MODULES: { key: PermissionModule; label: string; defaultLevel: PermissionLevel }[] = [
  { key: 'dashboard', label: 'Dashboard', defaultLevel: 'edit' },
  { key: 'reports', label: 'Ver/Radicar Informes', defaultLevel: 'edit' },
  { key: 'projects', label: 'Cartera de Proyectos', defaultLevel: 'edit' },
  { key: 'alerts', label: 'Alertas', defaultLevel: 'edit' },
  { key: 'seguimiento', label: 'Entregas en Campo', defaultLevel: 'edit' },
  { key: 'peticiones', label: 'Peticiones & PQRS', defaultLevel: 'edit' },
  { key: 'lists', label: 'Listas Maestras', defaultLevel: 'edit' },
  { key: 'drive_links', label: 'Fuentes Drive', defaultLevel: 'edit' },
  { key: 'file_cleaner', label: 'Limpieza de Archivos', defaultLevel: 'none' },
  { key: 'contratacion', label: 'Contratación', defaultLevel: 'none' },
  { key: 'arl', label: 'ARL: ver pendientes (ver) y llenar datos (editar)', defaultLevel: 'none' },
  { key: 'arl_afiliacion', label: 'ARL: descargar plantilla y confirmar afiliaciones (editar)', defaultLevel: 'none' },
  { key: 'geocampo', label: 'Geo Campo', defaultLevel: 'none' },
];

const PERMISSION_LABEL: Record<PermissionLevel, string> = { none: 'Sin acceso', view: 'Solo ver', edit: 'Editar' };

// Agrupa los módulos igual que las tarjetas de la pantalla de inicio
// (HomeHubView): cada tarjeta es un sistema al que la persona entra, y
// adentro tiene sus propias secciones con permiso independiente. Un módulo
// con un solo elemento (Geo Campo, Contratación) no necesita desplegarse --
// su selector de nivel ES el control de acceso a esa tarjeta.
interface PermissionCard { id: string; label: string; description: string; icon: LucideIcon; iconBg: string; iconText: string; modules: PermissionModule[] }

const PERMISSION_CARDS: PermissionCard[] = [
  {
    id: 'geocampo', label: 'Geo Campo', icon: MapPin, iconBg: 'bg-emerald-50', iconText: 'text-emerald-700',
    description: 'Sistema externo de georreferenciación y visitas de campo.', modules: ['geocampo'],
  },
  {
    id: 'informes', label: 'Informes', icon: FileBarChart2, iconBg: 'bg-teal-50', iconText: 'text-teal-700',
    description: 'Dashboard, informes, proyectos, alertas, entregas en campo y peticiones.',
    modules: ['dashboard', 'reports', 'projects', 'alerts', 'seguimiento', 'peticiones'],
  },
  {
    id: 'contratacion', label: 'Contratación', icon: UserCheck, iconBg: 'bg-amber-50', iconText: 'text-amber-700',
    description: 'Personal contratado, cuentas de cobro y afiliación a la ARL por proyecto.', modules: ['contratacion', 'arl', 'arl_afiliacion'],
  },
  {
    id: 'ajustes', label: 'Ajustes', icon: Settings, iconBg: 'bg-indigo-50', iconText: 'text-indigo-700',
    description: 'Listas maestras, fuentes de Google Drive y limpieza de archivos.',
    modules: ['lists', 'drive_links', 'file_cleaner'],
  },
];

const moduleLabel = (key: PermissionModule) => MODULES.find((m) => m.key === key)?.label ?? key;
const moduleDefault = (key: PermissionModule) => MODULES.find((m) => m.key === key)?.defaultLevel ?? 'edit';

const PermissionCardRow: React.FC<{
  card: PermissionCard;
  permissions: Partial<Record<PermissionModule, PermissionLevel>>;
  setPermissions: React.Dispatch<React.SetStateAction<Partial<Record<PermissionModule, PermissionLevel>>>>;
}> = ({ card, permissions, setPermissions }) => {
  const levelOf = (key: PermissionModule) => permissions[key] ?? moduleDefault(key);
  const setLevel = (key: PermissionModule, level: PermissionLevel) => setPermissions((prev) => ({ ...prev, [key]: level }));

  if (card.modules.length === 1) {
    const key = card.modules[0];
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${card.iconBg} ${card.iconText}`}>
            <card.icon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-800">{card.label}</p>
            <p className="truncate text-[10.5px] text-slate-500">{card.description}</p>
          </div>
        </div>
        <ListaDesplegable
          label={`Permiso de ${card.label}`}
          value={levelOf(key)}
          onChange={(v) => setLevel(key, v as PermissionLevel)}
          opciones={(['none', 'view', 'edit'] as PermissionLevel[]).map((level) => ({ value: level, label: PERMISSION_LABEL[level] }))}
          className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] outline-none focus:border-teal-600"
        />
      </div>
    );
  }

  const activa = card.modules.some((m) => levelOf(m) !== 'none');
  const toggleActiva = (checked: boolean) => {
    setPermissions((prev) => {
      const next = { ...prev };
      for (const m of card.modules) next[m] = checked ? (prev[m] && prev[m] !== 'none' ? prev[m] : 'edit') : 'none';
      return next;
    });
  };

  return (
    <div className="rounded-lg border border-slate-200">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${card.iconBg} ${card.iconText}`}>
            <card.icon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-800">{card.label}</p>
            <p className="truncate text-[10.5px] text-slate-500">{card.description}</p>
          </div>
        </div>
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={activa} onChange={(e) => toggleActiva(e.target.checked)} className="rounded text-teal-600" />
          Acceso habilitado
        </label>
      </div>
      {activa && (
        <div className="grid grid-cols-1 gap-1.5 border-t border-slate-100 p-2.5 sm:grid-cols-2">
          {card.modules.map((key) => (
            <div key={key} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
              <span className="text-slate-700">{moduleLabel(key)}</span>
              <ListaDesplegable
                label={`Permiso de ${moduleLabel(key)}`}
                value={levelOf(key)}
                onChange={(v) => setLevel(key, v as PermissionLevel)}
                opciones={(['none', 'view', 'edit'] as PermissionLevel[]).map((level) => ({ value: level, label: PERMISSION_LABEL[level] }))}
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] outline-none focus:border-teal-600"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const UserRow: React.FC<{
  user: AuthorizedUser;
  isSelf: boolean;
  defaultOpen: boolean;
  projects: UsersManagementViewProps['projects'];
  onUpdateUser: UsersManagementViewProps['onUpdateUser'];
  onRemoveUser: UsersManagementViewProps['onRemoveUser'];
  onSendTestEmail: UsersManagementViewProps['onSendTestEmail'];
}> = ({ user, isSelf, defaultOpen, projects, onUpdateUser, onRemoveUser, onSendTestEmail }) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [email, setEmail] = useState(user.email);
  const [name, setName] = useState(user.name || '');
  const [isAdmin, setIsAdmin] = useState(user.isAdmin);
  const [active, setActive] = useState(user.active);
  const [permissions, setPermissions] = useState<Partial<Record<PermissionModule, PermissionLevel>>>(user.permissions || {});
  const [projectIds, setProjectIds] = useState<string[] | null>(user.projectIds);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [testStatus, setTestStatus] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const [error, setError] = useState('');

  const emailChanged = email.trim().toLowerCase() !== user.email;
  const isDirty =
    emailChanged ||
    name !== (user.name || '') ||
    isAdmin !== user.isAdmin ||
    active !== user.active ||
    JSON.stringify(permissions) !== JSON.stringify(user.permissions || {}) ||
    JSON.stringify([...(projectIds ?? [])].sort()) !== JSON.stringify([...(user.projectIds ?? [])].sort());

  const handleSave = async () => {
    if (emailChanged && !window.confirm(`¿Cambiar el correo de ${user.email} a ${email.trim().toLowerCase()}? Se cerrará cualquier sesión activa de esa cuenta.`)) {
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      await onUpdateUser(user.email, { name, isAdmin, active, permissions, projectIds, ...(emailChanged ? { newEmail: email.trim().toLowerCase() } : {}) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible guardar los cambios.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!window.confirm(`¿Quitar el acceso de ${user.email}? Ya no podrá iniciar sesión.`)) return;
    setIsDeleting(true);
    try {
      await onRemoveUser(user.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible quitar el usuario.');
      setIsDeleting(false);
    }
  };

  const handleSendTestEmail = async () => {
    setIsSendingTest(true);
    setTestStatus(null);
    try {
      await onSendTestEmail(user.email);
      setTestStatus({ tone: 'success', message: `Correo de prueba enviado a ${user.email}.` });
    } catch (err) {
      setTestStatus({ tone: 'error', message: err instanceof Error ? err.message : 'No fue posible enviar el correo de prueba.' });
    } finally {
      setIsSendingTest(false);
    }
  };

  // Un módulo sin valor guardado toma su defaultLevel (misma regla que
  // levelOf() en AuthContext) — contar solo las claves explícitas subestima
  // el resumen y hace parecer que un permiso no se guardó.
  const summaryPermCount = MODULES.filter((m) => (user.permissions?.[m.key] ?? m.defaultLevel) === 'edit').length;

  return (
    <div className={`rounded-xl border overflow-hidden ${user.active ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-70'}`}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-50/80 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />}
          <div className="min-w-0">
            <p className="font-mono text-xs font-bold text-slate-900 truncate">{user.email}</p>
            <p className="text-[11px] text-slate-500 truncate">{user.name || 'Sin nombre'}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isSelf && <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-700">Tú</span>}
          <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${user.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
            {user.active ? 'Activo' : 'Inactivo'}
          </span>
          {!user.isAdmin && <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{summaryPermCount}/{MODULES.length} editables</span>}
        </div>
      </button>

      {isOpen && (
        <div className="border-t border-slate-100 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} disabled={isSelf} className="rounded text-teal-600" />
              Activo
            </label>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} disabled={isSelf} className="rounded text-teal-600" />
              Administrador
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <div className="flex-1 min-w-52">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Correo de Gmail</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isSelf}
                placeholder="persona@gmail.com"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg outline-none focus:border-teal-600 disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>
            <div className="flex-1 min-w-52">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Nombre</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nombre completo"
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-teal-600"
              />
            </div>
          </div>
          {isSelf && <p className="text-[10.5px] text-slate-400 italic">No puedes editar tu propio correo — pídele a otro administrador que lo cambie.</p>}
          {emailChanged && (
            <p className="text-[10.5px] text-amber-600">Al guardar, se cerrará cualquier sesión activa de {user.email}.</p>
          )}

          {!isAdmin && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Permisos de acceso</p>
              <p className="text-[10.5px] text-slate-400 mb-1.5">Igual que las tarjetas de la pantalla de inicio: actívala para dar acceso y, adentro, ajusta cada sección por separado.</p>
              <div className="space-y-2">
                {PERMISSION_CARDS.map((card) => (
                  <PermissionCardRow key={card.id} card={card} permissions={permissions} setPermissions={setPermissions} />
                ))}
              </div>
            </div>
          )}
          {isAdmin && <p className="text-[11px] text-slate-500 italic">Los administradores tienen acceso total a todos los módulos.</p>}

          {!isAdmin && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Acceso a proyectos</p>
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={projectIds === null}
                    onChange={(e) => setProjectIds(e.target.checked ? null : [])}
                    className="rounded text-teal-600"
                  />
                  Todos los proyectos
                </label>
              </div>
              {projectIds !== null && (
                projects.length === 0 ? (
                  <p className="text-[11px] text-slate-400">No hay proyectos creados todavía.</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-40 overflow-y-auto rounded-lg border border-slate-200 p-2">
                    {projects.map((p) => (
                      <label key={p.id} className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={projectIds.includes(p.id)}
                          onChange={(e) =>
                            setProjectIds((prev) =>
                              e.target.checked ? [...(prev ?? []), p.id] : (prev ?? []).filter((id) => id !== p.id),
                            )
                          }
                          className="rounded text-teal-600"
                        />
                        <span className="truncate">{p.name}</span>
                      </label>
                    ))}
                  </div>
                )
              )}
            </div>
          )}

          {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
          {testStatus && (
            <p className={`text-xs font-semibold ${testStatus.tone === 'success' ? 'text-emerald-600' : 'text-rose-600'}`}>{testStatus.message}</p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
            <button
              type="button"
              onClick={handleSendTestEmail}
              disabled={isSendingTest}
              title="Envía un correo de prueba para confirmar que este correo está bien escrito y le llega"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 rounded-lg disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {isSendingTest ? 'Enviando...' : 'Enviar correo de prueba'}
            </button>
            {!isSelf && (
              <button
                type="button"
                onClick={handleRemove}
                disabled={isDeleting}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isDeleting ? 'Quitando...' : 'Quitar acceso'}
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={!isDirty || isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              {isSaving ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

function formatSweepResult(kind: string, result: Record<string, unknown> | null): string {
  if (!result) return 'Sin datos aún.';
  if (result.skipped) return `Omitido (${result.skipped}).`;
  if (result.error) return `Error: ${String(result.error)}`;
  if (kind === 'deteccion_entregas') {
    return `${result.checked ?? 0} informe(s) revisados · ${result.advanced ?? 0} avanzado(s).`;
  }
  if (kind === 'importacion_cronograma') {
    return `${result.projectsChecked ?? 0} proyecto(s) revisados · ${result.imported ?? 0} importado(s) · ${result.failed ?? 0} con error.`;
  }
  return `${result.evaluated ?? 0} alerta(s) evaluadas · ${result.sent ?? 0} enviada(s).`;
}

type LogEntry = { time: string; message: string; tone: 'info' | 'success' | 'error' };

const LOG_TONE_CLASSES: Record<LogEntry['tone'], string> = {
  info: 'text-slate-500',
  success: 'text-emerald-700',
  error: 'text-rose-600',
};

// La detección de entregas se mide en minutos (corre cada 30 min); los
// recordatorios son de ritmo diario, así que se editan en horas.
const SWEEP_UNITS: Record<string, { label: string; factor: number; min: number; step: number }> = {
  recordatorios_alertas: { label: 'h', factor: 60, min: 1, step: 1 },
  importacion_cronograma: { label: 'h', factor: 60, min: 1, step: 1 },
};
const DEFAULT_UNIT = { label: 'min', factor: 1, min: 5, step: 5 };

function getSweepUnit(kind: string) {
  return SWEEP_UNITS[kind] || DEFAULT_UNIT;
}

// Qué hace cada barrido automático, en términos que alguien no técnico
// pueda leer -- antes solo se mostraba el slug técnico (ej.
// "deteccion_entregas") debajo del título, sin explicar su función real.
const SWEEP_DESCRIPTIONS: Record<string, string> = {
  deteccion_entregas:
    'Revisa el correo de Gmail conectado buscando la entrega esperada en el paso actual de cada informe activo; si encuentra una coincidencia, avanza el informe al siguiente paso automáticamente.',
  recordatorios_alertas:
    'Evalúa las alertas programadas, los pasos de informes vencidos o próximos a vencer, y las peticiones pendientes de respuesta, y envía los correos de recordatorio a los responsables que correspondan.',
  importacion_cronograma:
    'Lee la hoja de cálculo de Seguimiento (Google Sheets) de cada proyecto y sincroniza sus pistas y avances del cronograma con la app.',
};

// Convierte milisegundos a un texto corto en español ("3 h", "2 día(s)")
// para los tooltips de estado -- evita decimales raros tipo "26.4 h".
function formatElapsedLabel(ms: number): string {
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} día(s)`;
}

const EMAIL_KIND_LABELS: Record<string, string> = {
  manual: 'Manual ("Enviar ahora")',
  recordatorio_paso: 'Recordatorio de paso',
  recordatorio_general: 'Recordatorio general',
  peticion_recordatorio: 'Recordatorio de petición',
  peticion_asignacion: 'Asignación de petición',
  prueba: 'Correo de prueba',
};

const EmailLogSection: React.FC<{ entries: EmailLogEntry[] }> = ({ entries }) => {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div>
        <p className="text-sm font-bold text-slate-900">Historial de Correos Enviados</p>
        <p className="text-[11px] text-slate-500">Cada correo que el sistema intenta enviar, manual o automático, queda registrado aquí (últimos 150).</p>
      </div>
      {entries.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 border-2 border-dashed border-slate-200 rounded-xl">
          Todavía no se ha enviado ningún correo.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100">
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Asunto</th>
                <th className="py-2 pr-3">Destinatarios</th>
                <th className="py-2 pr-3">Tipo</th>
                <th className="py-2 pr-3">Referencia</th>
                <th className="py-2 pr-3">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">
                    {new Date(entry.sentAt).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}
                  </td>
                  <td className="py-2 pr-3 text-slate-800 max-w-56 truncate" title={entry.subject}>{entry.subject}</td>
                  <td className="py-2 pr-3 text-slate-600 max-w-48 truncate" title={[...entry.to, ...(entry.cc ?? [])].join(', ')}>
                    {entry.to.length > 0 ? entry.to.join(', ') : '—'}
                    {entry.cc && entry.cc.length > 0 && <span className="text-slate-400"> (CC: {entry.cc.join(', ')})</span>}
                  </td>
                  <td className="py-2 pr-3 text-slate-600 whitespace-nowrap">{EMAIL_KIND_LABELS[entry.kind] || entry.kind}</td>
                  <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">
                    {entry.reportConsecutive || (entry.peticionRadicado ? `Pet. ${entry.peticionRadicado}` : '—')}
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    {entry.success ? (
                      entry.confirmed ? (
                        <span
                          className="inline-flex items-center gap-1 text-emerald-700 font-semibold cursor-help"
                          title={`Gmail confirmó la entrega del mensaje${entry.gmailMessageId ? ` (ID: ${entry.gmailMessageId})` : ''}.`}
                        >
                          <CheckCircle2 className="h-3 w-3" /> Enviado y confirmado
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-amber-700 font-semibold cursor-help"
                          title="Gmail aceptó el envío, pero no fue posible confirmar el mensaje de vuelta todavía."
                        >
                          <CheckCircle2 className="h-3 w-3" /> Enviado (sin confirmar)
                        </span>
                      )
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-600 font-semibold" title={entry.errorMessage || ''}>
                        <AlertTriangle className="h-3 w-3" /> Error
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

const SweepCard: React.FC<{
  sweep: SweepConfig;
  onUpdateSweep: UsersManagementViewProps['onUpdateSweep'];
  onTriggerSweep: UsersManagementViewProps['onTriggerSweep'];
}> = ({ sweep, onUpdateSweep, onTriggerSweep }) => {
  const unit = getSweepUnit(sweep.kind);
  const usesSchedule = sweep.kind !== 'importacion_cronograma';
  const [frequency, setFrequency] = useState(String(sweep.frequencyMinutes / unit.factor));
  const [newTime, setNewTime] = useState('08:00');
  const [isSavingFreq, setIsSavingFreq] = useState(false);
  const [isSavingTimes, setIsSavingTimes] = useState(false);
  const [isTogglingActive, setIsTogglingActive] = useState(false);
  const [isRunningNow, setIsRunningNow] = useState(false);
  const [error, setError] = useState('');
  const [log, setLog] = useState<LogEntry[]>([]);

  const pushLog = (message: string, tone: LogEntry['tone']) => {
    const time = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setLog((prev) => [{ time, message, tone }, ...prev].slice(0, 6));
  };

  const frequencyDirty = frequency !== String(sweep.frequencyMinutes / unit.factor);

  const lastRunLabel = sweep.lastRunAt ? new Date(sweep.lastRunAt).toLocaleString('es-CO') : null;
  const lastRunError =
    sweep.lastRunResult && typeof sweep.lastRunResult === 'object' && 'error' in sweep.lastRunResult
      ? String((sweep.lastRunResult as Record<string, unknown>).error)
      : null;

  const health = !sweep.lastRunAt
    ? {
        label: 'Sin ejecuciones aún',
        tone: 'slate',
        Icon: PauseCircle,
        detail: 'Todavía no se ha registrado ninguna corrida de esta automatización. Actívala o usa "Ejecutar ahora" para iniciar su historial.',
      }
    : !sweep.active
    ? {
        label: 'Desactivado',
        tone: 'slate',
        Icon: PauseCircle,
        detail: `Está apagada manualmente -- no va a correr sola hasta que actives el interruptor. Última ejecución registrada: ${lastRunLabel}.`,
      }
    : sweep.lastRunSuccess === false
    ? {
        label: 'Con errores',
        tone: 'rose',
        Icon: AlertTriangle,
        detail: `El último intento (${lastRunLabel}) falló${lastRunError ? `: ${lastRunError}` : ', sin detalle de error registrado.'}`,
      }
    : (() => {
        const elapsedMs = Date.now() - new Date(sweep.lastRunAt as string).getTime();
        const elapsedMinutes = elapsedMs / 60000;
        // Las horas programadas son diarias -- 26h de margen cubre un día
        // completo más el colchón de 15 min de la ventana de disparo.
        const staleThresholdMinutes = usesSchedule ? 26 * 60 : sweep.frequencyMinutes * 3;
        return elapsedMinutes > staleThresholdMinutes
          ? {
              label: 'Posible interrupción',
              tone: 'amber',
              Icon: AlertTriangle,
              detail: `Han pasado ${formatElapsedLabel(elapsedMs)} desde la última ejecución registrada (${lastRunLabel}), más de lo esperado entre corridas (~${formatElapsedLabel(staleThresholdMinutes * 60000)}). Puede que el cron de Vercel no se esté disparando -- revisa su configuración o usa "Ejecutar ahora" para confirmar manualmente.`,
            }
          : {
              label: 'Funcionando',
              tone: 'emerald',
              Icon: CheckCircle2,
              detail: `Corrió correctamente hace ${formatElapsedLabel(elapsedMs)} (${lastRunLabel}).`,
            };
      })();

  const toneClasses: Record<string, string> = {
    slate: 'bg-slate-100 text-slate-600',
    rose: 'bg-rose-50 text-rose-700',
    amber: 'bg-amber-50 text-amber-700',
    emerald: 'bg-emerald-50 text-emerald-700',
  };

  const handleToggleActive = async () => {
    setIsTogglingActive(true);
    setError('');
    try {
      await onUpdateSweep(sweep.kind, { active: !sweep.active });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible cambiar el estado.');
    } finally {
      setIsTogglingActive(false);
    }
  };

  const handleSaveFrequency = async () => {
    const enteredValue = Math.max(unit.min, Number(frequency) || 0);
    const minutes = enteredValue * unit.factor;
    setIsSavingFreq(true);
    setError('');
    try {
      await onUpdateSweep(sweep.kind, { frequencyMinutes: minutes });
      setFrequency(String(enteredValue));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible guardar la frecuencia.');
    } finally {
      setIsSavingFreq(false);
    }
  };

  const handleAddTime = async () => {
    if (!newTime || sweep.scheduledTimes.includes(newTime)) return;
    setIsSavingTimes(true);
    setError('');
    try {
      await onUpdateSweep(sweep.kind, { scheduledTimes: [...sweep.scheduledTimes, newTime] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible agregar la hora.');
    } finally {
      setIsSavingTimes(false);
    }
  };

  const handleRemoveTime = async (time: string) => {
    setIsSavingTimes(true);
    setError('');
    try {
      await onUpdateSweep(sweep.kind, { scheduledTimes: sweep.scheduledTimes.filter((t) => t !== time) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible quitar la hora.');
    } finally {
      setIsSavingTimes(false);
    }
  };

  const handleRunNow = async () => {
    setIsRunningNow(true);
    setError('');
    pushLog('Enviando solicitud al servidor...', 'info');
    try {
      const result = await onTriggerSweep(sweep.kind);
      pushLog(formatSweepResult(sweep.kind, result), 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No fue posible lanzar el barrido.';
      setError(message);
      pushLog(message, 'error');
    } finally {
      setIsRunningNow(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 shrink-0">
            <RadioTower className="h-4.5 w-4.5" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900" title={sweep.kind}>{sweep.label}</p>
            <p className="text-[11px] text-slate-500 mt-0.5">{SWEEP_DESCRIPTIONS[sweep.kind] ?? sweep.kind}</p>
          </div>
        </div>
        <span
          title={health.detail}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold cursor-help ${toneClasses[health.tone]}`}
        >
          <health.Icon className="h-3 w-3" />
          {health.label}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs">
        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
          <button
            type="button"
            role="switch"
            aria-checked={sweep.active}
            onClick={handleToggleActive}
            disabled={isTogglingActive}
            className={`relative h-5 w-9 rounded-full transition-colors disabled:opacity-50 ${sweep.active ? 'bg-teal-700' : 'bg-slate-300'}`}
          >
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${sweep.active ? 'translate-x-4' : 'translate-x-0.5'}`} />
          </button>
          <span className="font-semibold text-slate-700">{sweep.active ? 'Activo' : 'Desactivado'}</span>
        </label>

        {usesSchedule ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-700">Horas (Colombia):</span>
            {sweep.scheduledTimes.length === 0 && (
              <span className="text-[11px] text-amber-700">Sin horas configuradas -- no correrá solo.</span>
            )}
            {sweep.scheduledTimes.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-mono"
              >
                {t}
                <button
                  type="button"
                  onClick={() => handleRemoveTime(t)}
                  disabled={isSavingTimes}
                  title="Quitar esta hora"
                  className="p-0.5 rounded-full hover:bg-teal-100 disabled:opacity-50"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
            <input
              type="time"
              value={newTime}
              onChange={(e) => setNewTime(e.target.value)}
              className="px-2 py-1 border border-slate-200 rounded-lg outline-none focus:border-teal-600 text-[11px]"
            />
            <button
              type="button"
              onClick={handleAddTime}
              disabled={isSavingTimes || sweep.scheduledTimes.includes(newTime)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-teal-700 border border-teal-200 bg-teal-50 hover:bg-teal-100 rounded-lg disabled:opacity-50"
            >
              <Plus className="h-3 w-3" />
              Agregar hora
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-slate-700">Cada</span>
            <input
              id={`sweep-frequency-${sweep.kind}`}
              type="number"
              min={unit.min}
              step={unit.step}
              value={frequency}
              onChange={(e) => setFrequency(e.target.value)}
              className="w-16 px-2 py-1 border border-slate-200 rounded-lg outline-none focus:border-teal-600 text-center"
            />
            <span className="text-slate-500">{unit.label}</span>
            {frequencyDirty && (
              <button
                type="button"
                onClick={handleSaveFrequency}
                disabled={isSavingFreq}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
              >
                <Save className="h-3 w-3" />
                {isSavingFreq ? 'Guardando...' : 'Guardar'}
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={handleRunNow}
          disabled={isRunningNow}
          className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-teal-700 border border-teal-200 bg-teal-50 hover:bg-teal-100 rounded-lg disabled:opacity-50"
        >
          <Play className="h-3 w-3" />
          {isRunningNow ? 'Ejecutando...' : 'Ejecutar ahora'}
        </button>
      </div>

      <div className="border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
        <p>
          {sweep.lastRunAt
            ? `Última ejecución registrada: ${new Date(sweep.lastRunAt).toLocaleString('es-CO')}`
            : 'Aún no se ha ejecutado.'}
        </p>
        <p className="mt-0.5">{formatSweepResult(sweep.kind, sweep.lastRunResult)}</p>
      </div>

      <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 space-y-1 font-mono text-[10.5px] max-h-28 overflow-y-auto">
        {log.length === 0 ? (
          <p className="text-slate-400">Sin actividad reciente. Usa "Ejecutar ahora" para ver el progreso aquí.</p>
        ) : (
          log.map((entry, idx) => (
            <p key={idx} className={LOG_TONE_CLASSES[entry.tone]}>
              <span className="text-slate-400">[{entry.time}]</span> {entry.message}
            </p>
          ))
        )}
      </div>

      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
    </div>
  );
};

export const UsersManagementView: React.FC<UsersManagementViewProps> = ({
  users,
  currentUserEmail,
  projects,
  onAddUser,
  onUpdateUser,
  onRemoveUser,
  onSendTestEmail,
  sweeps,
  onUpdateSweep,
  onTriggerSweep,
  emailLog,
}) => {
  const [activeTab, setActiveTab] = useState<'admins' | 'users' | 'sweeps'>('users');
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setIsSaving(true);
    setError('');
    try {
      await onAddUser(newEmail.trim().toLowerCase(), newName.trim());
      setNewEmail('');
      setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible agregar el usuario.');
    } finally {
      setIsSaving(false);
    }
  };

  const admins = users.filter((u) => u.isAdmin);
  const regularUsers = users.filter((u) => !u.isAdmin);
  const visibleUsers = activeTab === 'admins' ? admins : regularUsers;

  return (
    <div id="view-users-management" className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
          <UserCog className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Usuarios Autorizados</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Solo las cuentas de Google listadas aquí pueden iniciar sesión. Controla por módulo si cada persona puede ver o editar.
          </p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-teal-700" />
          Autorizar nueva cuenta
        </h3>
        <form onSubmit={handleAdd} className="mt-3 flex flex-wrap items-end gap-2 text-xs">
          <div className="flex-1 min-w-50">
            <label className="block font-semibold text-slate-700 mb-1">Correo de Gmail</label>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="persona@gmail.com"
              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg outline-none focus:border-teal-600"
            />
          </div>
          <div className="flex-1 min-w-40">
            <label className="block font-semibold text-slate-700 mb-1">Nombre (opcional)</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nombre completo"
              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg outline-none focus:border-teal-600"
            />
          </div>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            {isSaving ? 'Guardando...' : 'Autorizar'}
          </button>
        </form>
        {error && <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p>}
      </div>

      <div className="flex items-center gap-2 border-b border-slate-200 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`px-4 py-2.5 font-bold border-b-2 transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
            activeTab === 'users' ? 'border-teal-700 text-teal-700' : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <UsersIcon className="w-4 h-4" />
          <span>Usuarios ({regularUsers.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('admins')}
          className={`px-4 py-2.5 font-bold border-b-2 transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
            activeTab === 'admins' ? 'border-teal-700 text-teal-700' : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <ShieldAlert className="w-4 h-4" />
          <span>Administradores ({admins.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sweeps')}
          className={`px-4 py-2.5 font-bold border-b-2 transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
            activeTab === 'sweeps' ? 'border-teal-700 text-teal-700' : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <RadioTower className="w-4 h-4" />
          <span>Barridos ({sweeps.length})</span>
        </button>
      </div>

      {activeTab === 'sweeps' ? (
        <div className="space-y-2.5">
          <p className="text-xs text-slate-500 -mt-1">
            Controla a qué horas del día se revisan las entregas por correo y se envían los recordatorios (hora Colombia), o lánzalos ya mismo.
          </p>
          {sweeps.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 border-2 border-dashed border-slate-200 rounded-xl">
              Sin barridos configurados todavía.
            </div>
          ) : (
            sweeps.map((s) => (
              <SweepCard key={s.kind} sweep={s} onUpdateSweep={onUpdateSweep} onTriggerSweep={onTriggerSweep} />
            ))
          )}

          <EmailLogSection entries={emailLog} />
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleUsers.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 border-2 border-dashed border-slate-200 rounded-xl">
              No hay usuarios en esta categoría.
            </div>
          ) : (
            visibleUsers.map((u, idx) => (
              <UserRow
                key={u.email}
                user={u}
                isSelf={u.email === currentUserEmail}
                defaultOpen={visibleUsers.length === 1 && idx === 0}
                projects={projects}
                onUpdateUser={onUpdateUser}
                onRemoveUser={onRemoveUser}
                onSendTestEmail={onSendTestEmail}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};
