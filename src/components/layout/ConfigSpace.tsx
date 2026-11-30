import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  FolderTree,
  MapPin,
  Settings2,
  Archive,
  Users,
  HardDrive,
  ShieldCheck,
  Activity,
  UserCog,
  Smartphone,
  ClipboardList,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { ActiveModule } from '../../types';

export type GeoCampoSectionKey = 'usuarios' | 'dispositivos' | 'formularios' | 'papelera';

// Sistema de organización pasado por el usuario (carpeta de Descargas
// "panel-de-configuración-—-seguimiento-de-informes-y-geocampo", un
// prototipo de AI Studio) -- se porta la estructura visual tal cual
// (encabezado, barra de navegación horizontal con las 9 secciones,
// tarjetas grandes por zona, vista de detalle con breadcrumb y
// anterior/siguiente), pero los íconos pasan a lucide-react (ya es la
// librería que usa el resto de la app, en vez de sumar Flaticon solo para
// esta pantalla) y el contenido real reemplaza el placeholder del
// prototipo: las 5 vistas de Seguimiento de Informes siguen siendo las
// mismas (children, que entrega App.tsx), y las 4 de GeoCampo siguen
// siendo el <iframe> embebido ya acordado con esa sesión.
type ConfigModuleId = 'seguimiento' | 'geocampo';

type ModuleTokens = {
  headingText: string;
  moduleIconBg: string;
  moduleIconText: string;
  cardIconBg: string;
  cardIconText: string;
  cardBorderHover: string;
  focusRing: string;
  navActiveBg: string;
  navActiveText: string;
  navActiveIndicator: string;
  navIconActive: string;
};

interface ConfigItem {
  id: string;
  moduleId: ConfigModuleId;
  title: string;
  description: string;
  icon: LucideIcon;
}

interface ConfigModule {
  id: ConfigModuleId;
  name: string;
  subtitle: string;
  icon: LucideIcon;
  tokens: ModuleTokens;
  items: ConfigItem[];
}

const SEGUIMIENTO_TOKENS: ModuleTokens = {
  headingText: 'text-violet-900',
  moduleIconBg: 'bg-violet-100',
  moduleIconText: 'text-violet-800',
  cardIconBg: 'bg-violet-100/80 group-hover:bg-violet-100',
  cardIconText: 'text-violet-800',
  cardBorderHover: 'hover:border-violet-300 focus-visible:border-violet-500',
  focusRing: 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-800',
  navActiveBg: 'bg-violet-50/90',
  navActiveText: 'text-violet-950 font-semibold',
  navActiveIndicator: 'bg-violet-700',
  navIconActive: 'text-violet-800',
};

const GEOCAMPO_TOKENS: ModuleTokens = {
  headingText: 'text-emerald-900',
  moduleIconBg: 'bg-emerald-100',
  moduleIconText: 'text-emerald-800',
  cardIconBg: 'bg-emerald-100/80 group-hover:bg-emerald-100',
  cardIconText: 'text-emerald-800',
  cardBorderHover: 'hover:border-emerald-300 focus-visible:border-emerald-600',
  focusRing: 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800',
  navActiveBg: 'bg-emerald-50/90',
  navActiveText: 'text-emerald-950 font-semibold',
  navActiveIndicator: 'bg-emerald-700',
  navIconActive: 'text-emerald-800',
};

const CONFIG_MODULES: ConfigModule[] = [
  {
    id: 'seguimiento',
    name: 'Seguimiento de Informes',
    subtitle: 'datos de esta app',
    icon: FolderTree,
    tokens: SEGUIMIENTO_TOKENS,
    items: [
      { id: 'lists', moduleId: 'seguimiento', title: 'Listas Maestras', description: 'Tipos de informe, roles, empresas y áreas.', icon: Archive },
      { id: 'users', moduleId: 'seguimiento', title: 'Equipo & Permisos', description: 'Usuarios autorizados y sus permisos.', icon: Users },
      { id: 'drive_links', moduleId: 'seguimiento', title: 'Fuentes Google Drive', description: 'Carpetas de origen y destino conectadas.', icon: HardDrive },
      { id: 'file_cleaner', moduleId: 'seguimiento', title: 'Limpieza de Archivos', description: 'Quita metadatos antes de compartir un archivo.', icon: ShieldCheck },
      { id: 'performance', moduleId: 'seguimiento', title: 'Rendimiento del Sistema', description: 'Salud y tiempos de respuesta de la app.', icon: Activity },
    ],
  },
  {
    id: 'geocampo',
    name: 'GeoCampo',
    subtitle: 'se configura aquí mismo, se guarda allá',
    icon: MapPin,
    tokens: GEOCAMPO_TOKENS,
    items: [
      { id: 'usuarios', moduleId: 'geocampo', title: 'Usuarios', description: 'Cuentas y roles de campo en GeoCampo.', icon: UserCog },
      { id: 'dispositivos', moduleId: 'geocampo', title: 'Dispositivos', description: 'Equipos autorizados a capturar registros.', icon: Smartphone },
      { id: 'formularios', moduleId: 'geocampo', title: 'Formularios', description: 'Constructor de formularios de campo.', icon: ClipboardList },
      { id: 'papelera', moduleId: 'geocampo', title: 'Papelera', description: 'Registros, fotos y usuarios eliminados.', icon: Trash2 },
    ],
  },
];

const ALL_ITEMS = CONFIG_MODULES.flatMap((m) => m.items);

function getModuleOf(item: ConfigItem): ConfigModule {
  return CONFIG_MODULES.find((m) => m.id === item.moduleId)!;
}

function geoCampoReturnUrl(section: GeoCampoSectionKey): string {
  return `https://geocampo-egdn.vercel.app/panel/?espacio=config&embed=1&ir=${section}`;
}

// Enlace de escape SIEMPRE visible junto al iframe -- navegación normal de
// nivel superior (no anidada), así que si por lo que sea el embebido no
// calza, abrir esto en pestaña nueva nunca falla.
function geoCampoDirectUrl(section: GeoCampoSectionKey): string {
  return `/api/auth/google/sso-geocampo?return=${encodeURIComponent(geoCampoReturnUrl(section))}`;
}

type GeoCampoFrameState =
  | { status: 'loading' }
  | { status: 'ready'; src: string }
  | { status: 'error'; message: string };

// Ilustración propia (sin depender de ningún servicio externo de imágenes)
// para los estados de conexión con GeoCampo -- dos nodos (Seguimiento en
// violeta, GeoCampo en verde) con un enlace animado mientras carga, o
// cortado y con una marca de alerta si falló.
function GeoCampoLinkIllustration({ broken }: { broken?: boolean }) {
  return (
    <svg width="168" height="96" viewBox="0 0 168 96" fill="none" aria-hidden="true" className="mx-auto">
      <rect x="4" y="28" width="56" height="40" rx="10" className="fill-violet-100 stroke-violet-300" strokeWidth="1.5" />
      <circle cx="32" cy="48" r="7" className="fill-violet-500" />
      <rect x="108" y="28" width="56" height="40" rx="10" className={broken ? 'fill-rose-50 stroke-rose-200' : 'fill-emerald-100 stroke-emerald-300'} strokeWidth="1.5" />
      <circle cx="136" cy="48" r="7" className={broken ? 'fill-rose-400' : 'fill-emerald-500'} />
      <line
        x1="60"
        y1="48"
        x2="108"
        y2="48"
        strokeWidth="2.5"
        strokeLinecap="round"
        className={broken ? 'stroke-rose-300' : 'stroke-emerald-400 animate-pulse'}
        strokeDasharray={broken ? '5 5' : undefined}
      />
      {broken && (
        <g transform="translate(76 12)">
          <circle cx="8" cy="8" r="9" className="fill-rose-500" />
          <text x="8" y="12.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="white">!</text>
        </g>
      )}
    </svg>
  );
}

interface ConfigSpaceProps {
  activeModule: ActiveModule;
  onSelectModule: (module: ActiveModule) => void;
  onGoHome: () => void;
  geoCampoSection: GeoCampoSectionKey | null;
  onSelectGeoCampoSection: (section: GeoCampoSectionKey | null) => void;
  canViewModule: (module: ActiveModule) => boolean;
  children: React.ReactNode;
}

export const ConfigSpace: React.FC<ConfigSpaceProps> = ({
  activeModule,
  onSelectModule,
  onGoHome,
  geoCampoSection,
  onSelectGeoCampoSection,
  canViewModule,
  children,
}) => {
  const visibleModules = CONFIG_MODULES.map((m) => ({
    ...m,
    items: m.id === 'seguimiento' ? m.items.filter((item) => canViewModule(item.id as ActiveModule)) : m.items,
  })).filter((m) => m.items.length > 0);
  const visibleItems = visibleModules.flatMap((m) => m.items);

  const activeItem = geoCampoSection
    ? ALL_ITEMS.find((i) => i.moduleId === 'geocampo' && i.id === geoCampoSection) ?? null
    : activeModule !== 'config_home'
      ? ALL_ITEMS.find((i) => i.moduleId === 'seguimiento' && i.id === activeModule) ?? null
      : null;

  const selectItem = (item: ConfigItem) => {
    if (item.moduleId === 'geocampo') {
      onSelectGeoCampoSection(item.id as GeoCampoSectionKey);
    } else {
      onSelectGeoCampoSection(null);
      onSelectModule(item.id as ActiveModule);
    }
  };

  const goToOverview = () => {
    onSelectGeoCampoSection(null);
    onSelectModule('config_home');
  };

  const currentIndex = activeItem ? visibleItems.findIndex((i) => i.id === activeItem.id && i.moduleId === activeItem.moduleId) : -1;
  const prevItem = currentIndex > 0 ? visibleItems[currentIndex - 1] : null;
  const nextItem = currentIndex >= 0 && currentIndex < visibleItems.length - 1 ? visibleItems[currentIndex + 1] : null;

  // Desplazamiento horizontal de la barra de navegación con flechas en los
  // bordes, igual que el prototipo -- solo aparecen si hay contenido oculto.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const updateScrollIndicators = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);
  useEffect(() => {
    updateScrollIndicators();
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(updateScrollIndicators);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateScrollIndicators, visibleItems.length]);
  const scrollNav = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: direction === 'left' ? -240 : 240, behavior: 'smooth' });
  };

  // Pide el JWT con un fetch normal de ESTA página (no desde dentro del
  // iframe) -- acá la cookie app_session siempre viaja porque es una
  // petición de nivel superior al mismo sitio, a diferencia de cuando el
  // iframe intentaba resolverlo él mismo. El JWT ya viene listo en el src
  // del iframe desde el primer render, sin ningún salto a Google adentro.
  const [frameState, setFrameState] = useState<GeoCampoFrameState | null>(null);
  const loadGeoCampoFrame = useCallback((section: GeoCampoSectionKey) => {
    setFrameState({ status: 'loading' });
    const returnUrl = geoCampoReturnUrl(section);
    fetch(`/api/auth/google/sso-geocampo?format=json&return=${encodeURIComponent(returnUrl)}`)
      .then(async (res) => {
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.data?.jwt) {
          setFrameState({ status: 'error', message: payload?.errors?.[0] || 'No fue posible conectar con GeoCampo.' });
          return;
        }
        setFrameState({ status: 'ready', src: `${returnUrl}#sso=${payload.data.jwt}` });
      })
      .catch(() => setFrameState({ status: 'error', message: 'No fue posible conectar con GeoCampo.' }));
  }, []);
  useEffect(() => {
    if (geoCampoSection) loadGeoCampoFrame(geoCampoSection);
    else setFrameState(null);
  }, [geoCampoSection, loadGeoCampoFrame]);

  // Si la sesión de GeoCampo caduca con el iframe ya abierto (pase vencido,
  // o su sesión de 30 días expira), nos avisa por postMessage en vez de
  // navegar el iframe él mismo -- pedimos un JWT nuevo y remontamos, sin que
  // la persona tenga que darle a "Reintentar" a mano.
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://geocampo-egdn.vercel.app') return;
      if (event.data?.source !== 'geocampo' || event.data?.type !== 'sso-required') return;
      if (geoCampoSection) loadGeoCampoFrame(geoCampoSection);
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [geoCampoSection, loadGeoCampoFrame]);

  return (
    <div className="min-h-screen text-slate-900" style={{ background: '#F8F9FB' }}>
      {/* Encabezado */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6 sm:py-3 lg:px-8">
          <button
            type="button"
            onClick={goToOverview}
            className="group flex min-w-0 items-center gap-3 rounded-xl p-1 -m-1 text-left transition-colors hover:bg-slate-50"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs ring-1 ring-slate-900/10 transition-transform group-hover:scale-[1.03]">
              <Settings2 className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-slate-900 sm:text-lg">Panel de Configuración</h1>
              <p className="truncate text-xs text-slate-600 sm:text-[13px]">Seguimiento de Informes y GeoCampo, en un solo lugar</p>
            </span>
          </button>

          <button
            type="button"
            onClick={onGoHome}
            className="group inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-2xs transition-all hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.98]"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-slate-600 transition-transform group-hover:-translate-x-0.5 group-hover:text-slate-900" />
            Inicio
          </button>
        </div>
      </header>

      {/* Barra de navegación horizontal -- las 9 secciones, de un vistazo */}
      <div className="border-b border-slate-200/90 bg-white">
        <nav aria-label="Secciones de configuración" className="relative mx-auto max-w-7xl px-2 sm:px-6 lg:px-8">
          {canScrollLeft && (
            <>
              <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-12 bg-gradient-to-r from-white via-white/90 to-transparent sm:left-4 lg:left-6" />
              <button
                type="button"
                onClick={() => scrollNav('left')}
                className="absolute top-1/2 left-1.5 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg border border-slate-200 bg-white/95 text-slate-700 shadow-xs hover:border-slate-300 hover:bg-slate-50 sm:left-4 lg:left-6"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          <div
            ref={scrollRef}
            onScroll={updateScrollIndicators}
            className="flex items-center gap-0.5 overflow-x-auto px-2 py-1.5 sm:px-0"
            style={{ scrollbarWidth: 'none' }}
          >
            {visibleModules.map((mod, modIdx) => (
              <React.Fragment key={mod.id}>
                {modIdx > 0 && <div className="mx-1 h-5 w-px shrink-0 bg-slate-200 xl:mx-1.5" />}
                <div className="flex shrink-0 items-center gap-0.5">
                  {mod.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeItem?.id === item.id && activeItem.moduleId === item.moduleId;
                    return (
                      <button
                        key={`${item.moduleId}-${item.id}`}
                        type="button"
                        onClick={() => selectItem(item)}
                        className={[
                          'group relative inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-[13px] transition-all',
                          mod.tokens.focusRing,
                          isActive ? `${mod.tokens.navActiveBg} ${mod.tokens.navActiveText}` : 'font-medium text-slate-700 hover:bg-slate-50',
                        ].join(' ')}
                      >
                        <Icon className={`h-[15px] w-[15px] shrink-0 ${isActive ? mod.tokens.navIconActive : 'text-slate-500 group-hover:text-slate-800'}`} />
                        {item.title}
                        <span
                          className={[
                            'pointer-events-none absolute right-2.5 bottom-0.5 left-2.5 h-0.5 rounded-full transition-all',
                            isActive ? `${mod.tokens.navActiveIndicator} opacity-100 scale-x-100` : 'bg-slate-300 opacity-0 scale-x-50 group-hover:opacity-40 group-hover:scale-x-90',
                          ].join(' ')}
                        />
                      </button>
                    );
                  })}
                </div>
              </React.Fragment>
            ))}
          </div>

          {canScrollRight && (
            <>
              <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-12 bg-gradient-to-l from-white via-white/90 to-transparent sm:right-4 lg:right-6" />
              <button
                type="button"
                onClick={() => scrollNav('right')}
                className="absolute top-1/2 right-1.5 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg border border-slate-200 bg-white/95 text-slate-700 shadow-xs hover:border-slate-300 hover:bg-slate-50 sm:right-4 lg:right-6"
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </nav>
      </div>

      {/* Contenido */}
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {activeItem ? (
          <div className="space-y-6">
            {/* Ruta de navegación */}
            <nav className="flex flex-wrap items-center gap-1.5 text-[13px] text-slate-600">
              <button type="button" onClick={goToOverview} className="inline-flex min-h-[32px] items-center rounded-md px-2 py-1 font-medium text-slate-700 hover:bg-slate-200/60 hover:text-slate-900">
                Panel de Configuración
              </button>
              <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
              <span className={`font-medium ${getModuleOf(activeItem).tokens.headingText}`}>{getModuleOf(activeItem).name}</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
              <span className="font-semibold text-slate-900">{activeItem.title}</span>
            </nav>

            {/* Encabezado de la sección + navegación anterior/siguiente */}
            <section className="rounded-xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8">
              <div className="flex flex-col gap-5 border-b border-slate-200/80 pb-6 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-4">
                  <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${getModuleOf(activeItem).tokens.cardIconBg} ${getModuleOf(activeItem).tokens.cardIconText}`}>
                    <activeItem.icon className="h-[22px] w-[22px]" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold tracking-wide text-slate-600">
                      <span className={getModuleOf(activeItem).tokens.headingText}>{getModuleOf(activeItem).name}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span>{getModuleOf(activeItem).subtitle}</span>
                    </p>
                    <h2 className="mt-1 text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{activeItem.title}</h2>
                    <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600">{activeItem.description}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {prevItem && (
                    <button type="button" onClick={() => selectItem(prevItem)} className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900">
                      <ArrowLeft className="h-3.5 w-3.5" />
                      {prevItem.title}
                    </button>
                  )}
                  {nextItem && (
                    <button type="button" onClick={() => selectItem(nextItem)} className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900">
                      {nextItem.title}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-6">
                {activeItem.moduleId === 'geocampo' ? (
                  <div className="space-y-3">
                    {frameState?.status === 'ready' && (
                      <iframe
                        key={activeItem.id}
                        src={frameState.src}
                        title={`GeoCampo · ${activeItem.title}`}
                        className="w-full border-0 rounded-lg"
                        style={{ height: 'calc(100vh - 380px)', minHeight: 420 }}
                      />
                    )}

                    {frameState?.status === 'loading' && (
                      <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 py-16">
                        <GeoCampoLinkIllustration />
                        <p className="text-sm font-medium text-slate-700">Conectando con GeoCampo…</p>
                      </div>
                    )}

                    {frameState?.status === 'error' && (
                      <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-rose-200 bg-rose-50/40 py-16 text-center px-6">
                        <GeoCampoLinkIllustration broken />
                        <p className="text-sm font-semibold text-slate-800">No se pudo conectar con GeoCampo</p>
                        <p className="max-w-sm text-xs text-slate-600">{frameState.message}</p>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => loadGeoCampoFrame(activeItem.id as GeoCampoSectionKey)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Reintentar
                          </button>
                          <a
                            href={geoCampoDirectUrl(activeItem.id as GeoCampoSectionKey)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                          >
                            Abrir en pestaña nueva <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    )}

                    {/* Escape siempre disponible, incluso con el iframe ya cargado --
                        algunas ventanas internas de GeoCampo se ven mejor a pantalla completa. */}
                    {frameState?.status === 'ready' && (
                      <a
                        href={geoCampoDirectUrl(activeItem.id as GeoCampoSectionKey)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-900"
                      >
                        Abrir en pestaña nueva <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ) : (
                  children
                )}
              </div>
            </section>
          </div>
        ) : (
          <div className="space-y-12">
            {visibleModules.map((mod) => {
              const ModIcon = mod.icon;
              return (
                <section key={mod.id} aria-label={mod.name}>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-200/80 pb-3.5">
                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${mod.tokens.moduleIconBg} ${mod.tokens.moduleIconText}`}>
                        <ModIcon className="h-[15px] w-[15px]" />
                      </span>
                      <h2 className={`text-[15px] font-semibold tracking-tight sm:text-base ${mod.tokens.headingText}`}>{mod.name}</h2>
                      <span className="text-slate-400">—</span>
                      <p className="text-[13px] font-medium text-slate-600">{mod.subtitle}</p>
                    </div>
                    <p className="text-xs font-medium text-slate-600 tabular-nums">
                      {mod.items.length} {mod.items.length === 1 ? 'sección' : 'secciones'}
                    </p>
                  </div>

                  <div className={mod.id === 'seguimiento' ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5' : 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 sm:gap-5'}>
                    {mod.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={`${item.moduleId}-${item.id}`}
                          type="button"
                          onClick={() => selectItem(item)}
                          className={[
                            'group relative flex h-full min-h-[152px] flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-5 text-left sm:p-6',
                            'shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-[transform,box-shadow,border-color] duration-200',
                            'hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-10px_rgba(15,23,42,0.12)] active:translate-y-0 active:scale-[0.99]',
                            mod.tokens.cardBorderHover,
                            mod.tokens.focusRing,
                          ].join(' ')}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors ${mod.tokens.cardIconBg} ${mod.tokens.cardIconText}`}>
                              <Icon className="h-5 w-5" />
                            </span>
                            <span className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </span>
                          </div>
                          <div className="mt-5">
                            <h3 className="text-[15.5px] font-semibold leading-snug tracking-[-0.01em] text-slate-900">{item.title}</h3>
                            <p className="mt-1.5 text-[13.5px] leading-relaxed text-slate-600">{item.description}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
