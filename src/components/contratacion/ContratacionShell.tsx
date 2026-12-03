import React, { useEffect, useRef, useState } from 'react';
import { Bell, ChartColumn, ChartNoAxesColumnIncreasing, ChevronDown, FileText, Handshake, House, LogOut, Settings, type LucideIcon } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';

// Marco visual de Contratación: menú lateral, avisos y menú del usuario.

// Los formularios heredan la fuente en index.css (fuera de capas), por eso el
// tamaño y el grosor de botones y listas van con "!".

// Menú desplegable: se cierra con clic afuera o con Escape.
export const Dropdown: React.FC<{
  label: string; buttonClass: string; button: React.ReactNode; panelClass?: string; disabled?: boolean; children: (close: () => void) => React.ReactNode;
}> = ({ label, buttonClass, button, panelClass = 'w-64', disabled, children }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={label} aria-expanded={open} disabled={disabled} onClick={() => setOpen((v) => !v)} className={buttonClass}>{button}</button>
      {open && (
        <div className={`absolute right-0 z-40 mt-2 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-blue-100 bg-white py-1.5 shadow-xl shadow-blue-900/10 ${panelClass}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
};

export const MENU_ITEM = 'flex w-full items-center gap-2 px-4 py-2 text-left text-[13px]! font-medium! text-slate-700 hover:bg-blue-50 hover:text-blue-700';

export const UserMenu: React.FC = () => {
  const { user, logout } = useAuth();
  const name = user.name || user.email;
  const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <Dropdown
      label="Menú de usuario"
      buttonClass="flex items-center gap-2 text-[13px]! font-semibold! text-slate-900"
      button={<>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-purple-700 text-[10px] font-bold text-white">{initials}</span>
        <span className="hidden max-w-44 truncate sm:block">{name}</span>
        <ChevronDown className="h-4 w-4 text-slate-500" />
      </>}
    >
      {() => (
        <>
          <p className="truncate border-b border-slate-100 px-4 pb-2 pt-1 text-[11px] text-slate-500">{user.email}</p>
          <button type="button" onClick={() => void logout()} className={MENU_ITEM}><LogOut className="h-4 w-4" /> Cerrar sesión</button>
        </>
      )}
    </Dropdown>
  );
};

export interface Pendiente { key: string; label: string; count: number }

export const PendientesBell: React.FC<{ pendientes: Pendiente[]; onSelect: (key: string) => void }> = ({ pendientes, onSelect }) => (
  <Dropdown
    label={`Pendientes: ${pendientes.length}`}
    panelClass="w-72"
    buttonClass="relative flex h-8 w-8 items-center justify-center rounded-full text-blue-700 hover:bg-blue-100"
    button={<>
      <Bell className="h-[18px] w-[18px] fill-current" />
      {pendientes.length > 0 && <span className="absolute right-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold text-white">{pendientes.length}</span>}
    </>}
  >
    {(close) => (
      <>
        <p className="border-b border-slate-100 px-4 pb-2 pt-1 text-xs font-bold text-slate-900">Pendientes del proyecto</p>
        {pendientes.length === 0 && <p className="px-4 py-4 text-xs text-slate-500">No hay pendientes.</p>}
        {pendientes.map((p) => (
          <button key={p.key} type="button" onClick={() => { onSelect(p.key); close(); }} className={MENU_ITEM}>
            <span className="flex-1">{p.label}</span>
            <span className="rounded-full bg-blue-50 px-2 text-[11px] font-bold text-blue-700">{p.count}</span>
          </button>
        ))}
      </>
    )}
  </Dropdown>
);

export interface EstadoSistema { ok: boolean; at: Date | null }

function fmtMomento(at: Date): string {
  const p = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }).formatToParts(at);
  const get = (type: string) => p.find((x) => x.type === type)?.value ?? '';
  return `${get('day')} ${get('month').replace('.', '')}. ${get('year')} • ${at.toTimeString().slice(0, 5)}`;
}

interface SidebarProps {
  estado: EstadoSistema;
  onGoHome: () => void;
  onGoInformes: (() => void) | null; // null = sin permiso
  onGoReportes: () => void;
  onGoConfig: (() => void) | null;
}

export const ContratacionSidebar: React.FC<SidebarProps> = ({ estado, onGoHome, onGoInformes, onGoReportes, onGoConfig }) => {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const ok = online && estado.ok;
  const items: { label: string; icon: LucideIcon; onClick: (() => void) | null; active?: boolean }[] = [
    { label: 'Inicio', icon: House, onClick: onGoHome },
    { label: 'Informes', icon: FileText, onClick: onGoInformes },
    { label: 'Contratación', icon: Handshake, onClick: () => undefined, active: true },
    { label: 'Reportes', icon: ChartColumn, onClick: onGoReportes },
    { label: 'Configuración', icon: Settings, onClick: onGoConfig },
  ];
  return (
    <aside className="relative z-30 flex shrink-0 items-center overflow-hidden bg-gradient-to-b from-[#12326f] via-[#0d2557] to-[#081a44] text-white lg:sticky lg:top-0 lg:h-screen lg:w-40 lg:flex-col lg:items-stretch">
      <svg viewBox="0 0 176 260" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-64 w-full lg:block">
        <path d="M0 92 C50 60 70 96 110 66 S160 30 176 34 V260 H0Z" fill="#1d4ed8" opacity=".18" />
        <path d="M0 120 C44 94 84 132 124 96 S164 66 176 70 V260 H0Z" fill="#2563eb" opacity=".2" />
        <path d="M0 92 C50 60 70 96 110 66 S160 30 176 34" fill="none" stroke="#3b82f6" strokeOpacity=".55" />
        <path d="M0 120 C44 94 84 132 124 96 S164 66 176 70" fill="none" stroke="#60a5fa" strokeOpacity=".4" />
      </svg>
      <div className="relative hidden flex-col items-center gap-2 px-3 pb-8 pt-7 text-center lg:flex">
        <ChartNoAxesColumnIncreasing className="h-11 w-11 text-sky-200" strokeWidth={3.4} aria-hidden="true" />
        <p className="text-[15px] font-bold leading-tight">Seguimiento<br />Informes</p>
      </div>
      <nav aria-label="Secciones" className="relative flex flex-1 gap-1 overflow-x-auto p-2 lg:flex-col lg:gap-2 lg:overflow-visible lg:px-2.5">
        {items.map(({ label, icon: Icon, onClick, active }) => onClick && (
          <button
            key={label}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={onClick}
            className={`flex shrink-0 items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-[13px]! transition-colors ${
              active ? 'bg-gradient-to-r from-[#2f6fd6] to-[#1e56b8] font-bold! text-white shadow-lg shadow-black/20' : `font-medium! hover:bg-white/10 ${label === 'Inicio' ? 'text-sky-300' : 'text-slate-200'}`
            }`}
          >
            <Icon className="h-[18px] w-[18px] shrink-0" /> {label}
          </button>
        ))}
      </nav>
      <div className="relative m-2.5 hidden rounded-xl bg-white/10 p-2.5 text-center backdrop-blur-sm lg:block" role="status">
        <p className="flex items-center justify-center gap-2 text-xs font-bold">
          <span className={`h-2.5 w-2.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-rose-500'}`} /> {ok ? 'Sistema en línea' : 'Sin conexión'}
        </p>
        {estado.at && <p className="mt-2 text-[10px] leading-relaxed text-blue-100/80">Última actualización:<br />{fmtMomento(estado.at)}</p>}
      </div>
    </aside>
  );
};
