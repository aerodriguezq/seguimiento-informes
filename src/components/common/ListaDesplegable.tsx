import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

// Listas que se abren SIEMPRE hacia abajo. La lista nativa (<select>) la
// ubica el sistema: en Mac se abre encima del campo y sin espacio se voltea
// hacia arriba.

export interface Opcion { value: string; label: string }

const ALTO_MAX = 288;
const ALTO_MIN = 140;
const MARGEN = 8;

const dentroDeFijo = (el: HTMLElement) => {
  for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
    if (getComputedStyle(n).position === 'fixed') return true;
  }
  return false;
};

interface PanelProps {
  anchor: React.RefObject<HTMLElement | null>;
  id: string;
  label: string;
  opciones: Opcion[];
  value: string;
  activo: number;
  onActivo: (index: number) => void;
  onElegir: (value: string) => void;
  onCerrar: () => void;
  absorbe?: boolean; // el clic afuera solo cierra, sin activar lo que haya debajo
}

// Va en un portal para que no la recorten las tablas con desplazamiento.
// - En la página: posición del documento; si no cabe, la página crece y baja.
// - En una ventana (algo con position: fixed): fija; se acorta a lo que haya
//   debajo.
const Panel: React.FC<PanelProps> = ({ anchor, id, label, opciones, value, activo, onActivo, onElegir, onCerrar, absorbe }) => {
  const ref = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' });

  useLayoutEffect(() => {
    const el = anchor.current;
    if (!el) return;
    const enVentana = dentroDeFijo(el);
    const alto = Math.min(ALTO_MAX, opciones.length * 32 + 16);
    const libre = () => window.innerHeight - el.getBoundingClientRect().bottom - 4 - MARGEN;
    if (enVentana && libre() < alto) el.scrollIntoView({ block: 'start' });

    const ubicar = () => {
      const r = el.getBoundingClientRect();
      const ancho = Math.min(Math.max(r.width, 176), window.innerWidth - MARGEN * 2);
      const left = Math.max(MARGEN, Math.min(r.left, window.innerWidth - ancho - MARGEN));
      setPos(enVentana
        ? { position: 'fixed', top: r.bottom + 4, left, width: ancho, maxHeight: Math.max(ALTO_MIN, Math.min(ALTO_MAX, libre())) }
        : { position: 'absolute', top: r.bottom + 4 + window.scrollY, left: left + window.scrollX, width: ancho, maxHeight: ALTO_MAX });
    };
    ubicar();
    const onScroll = (e: Event) => { if (!ref.current?.contains(e.target as Node)) ubicar(); };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!absorbe && !ref.current?.contains(target) && !el.contains(target)) onCerrar();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', ubicar);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', ubicar);
      document.removeEventListener('mousedown', onDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opciones.length]);

  // Ya ubicada: si quedó bajo el borde de la página, se baja hasta verla.
  useEffect(() => {
    if (pos.position === 'absolute') ref.current?.scrollIntoView({ block: 'nearest' });
  }, [pos.position]);

  useEffect(() => {
    const lista = ref.current;
    const opcion = lista?.children[activo] as HTMLElement | undefined;
    if (!lista || !opcion) return;
    if (opcion.offsetTop < lista.scrollTop) lista.scrollTop = opcion.offsetTop;
    else if (opcion.offsetTop + opcion.offsetHeight > lista.scrollTop + lista.clientHeight) lista.scrollTop = opcion.offsetTop + opcion.offsetHeight - lista.clientHeight;
  }, [activo, pos]);

  return createPortal(
    // El portal sigue burbujeando por React: sin stopPropagation, elegir una
    // opción también contaría como clic en la fila de la tabla.
    <div onClick={(e) => e.stopPropagation()}>
    {absorbe && <div className="fixed inset-0 z-[999]" aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={onCerrar} />}
    <ul ref={ref} id={id} role="listbox" aria-label={label} style={pos}
      className="z-[1000] overflow-y-auto overscroll-contain rounded-xl border border-blue-100 bg-white py-1 font-sans text-[13px] text-slate-800 shadow-xl shadow-blue-900/15">
      {opciones.map((o, i) => (
        <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value}
          // mousedown, no click: elige antes de que el campo pierda el foco.
          onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) onElegir(o.value); }}
          onMouseMove={() => { if (i !== activo) onActivo(i); }}
          className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 ${i === activo ? 'bg-blue-50 text-blue-700' : ''} ${o.value === value ? 'font-semibold' : ''}`}>
          <span className="min-w-0 flex-1">{o.label}</span>
          {o.value === value && <Check className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />}
        </li>
      ))}
    </ul>
    </div>,
    document.body,
  );
};

interface ListaDesplegableProps {
  label: string;
  value: string;
  opciones: Opcion[];
  onChange: (value: string) => void;
  className: string; // aspecto del botón
  disabled?: boolean;
  id?: string; // para <label htmlFor>
  placeholder?: string; // si el valor no está entre las opciones
}

export const aOpciones = (values: readonly string[]): Opcion[] => values.map((v) => ({ value: v, label: v }));

export const ListaDesplegable: React.FC<ListaDesplegableProps> = ({ label, value, opciones, onChange, className, disabled, id: htmlId, placeholder }) => {
  const ref = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [abierta, setAbierta] = useState(false);
  const [activo, setActivo] = useState(0);
  const busqueda = useRef({ texto: '', hora: 0 });
  const actual = opciones.findIndex((o) => o.value === value);

  const abrir = () => { setActivo(Math.max(0, actual)); setAbierta(true); };
  const elegir = (next: string) => {
    setAbierta(false);
    ref.current?.focus({ preventScroll: true });
    if (next !== value) onChange(next);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!abierta) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); abrir(); }
      return;
    }
    const mover = (i: number) => { e.preventDefault(); setActivo(Math.max(0, Math.min(opciones.length - 1, i))); };
    if (e.key === 'ArrowDown') mover(activo + 1);
    else if (e.key === 'ArrowUp') mover(activo - 1);
    else if (e.key === 'Home') mover(0);
    else if (e.key === 'End') mover(opciones.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (opciones[activo]) elegir(opciones[activo].value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAbierta(false); }
    else if (e.key === 'Tab') setAbierta(false);
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Escribir salta a la opción que empieza así.
      const ahora = Date.now();
      busqueda.current = { texto: (ahora - busqueda.current.hora > 700 ? '' : busqueda.current.texto) + e.key.toLowerCase(), hora: ahora };
      const i = opciones.findIndex((o) => o.label.toLowerCase().startsWith(busqueda.current.texto));
      if (i >= 0) setActivo(i);
    }
  };

  return (
    <>
      <button ref={ref} id={htmlId} type="button" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={abierta} aria-controls={abierta ? id : undefined}
        aria-activedescendant={abierta ? `${id}-${activo}` : undefined} disabled={disabled}
        onClick={() => (abierta ? setAbierta(false) : abrir())} onKeyDown={onKeyDown}
        className={`flex items-center justify-between gap-2 text-left ${className}`}>
        <span className={`min-w-0 truncate ${actual < 0 && placeholder ? 'opacity-60' : ''}`}>{opciones[actual]?.label ?? (placeholder || value)}</span>
        <ChevronDown className="h-4 w-4 shrink-0 opacity-70" aria-hidden="true" />
      </button>
      {abierta && <Panel anchor={ref} id={id} label={label} opciones={opciones} value={value} activo={activo} onActivo={setActivo} onElegir={elegir} onCerrar={() => setAbierta(false)} absorbe />}
    </>
  );
};

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Campo de texto libre con sugerencias, también hacia abajo.
export const CampoConSugerencias: React.FC<{ label: string; value: string; sugerencias: string[]; onChange: (value: string) => void; className: string }> = ({ label, value, sugerencias, onChange, className }) => {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  const [abierta, setAbierta] = useState(false);
  const [filtra, setFiltra] = useState(false); // al abrir se ven todas
  const [activo, setActivo] = useState(-1);
  const visibles = aOpciones(filtra ? sugerencias.filter((s) => sinTildes(s).includes(sinTildes(value))) : sugerencias);
  const mostrar = abierta && visibles.length > 0;

  const abrir = () => { setFiltra(false); setActivo(-1); setAbierta(true); };
  const elegir = (next: string) => { setAbierta(false); onChange(next); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (mostrar) setActivo(Math.min(visibles.length - 1, activo + 1)); else abrir(); }
    else if (!mostrar) return;
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo(Math.max(-1, activo - 1)); }
    else if (e.key === 'Enter' && activo >= 0) { e.preventDefault(); elegir(visibles[activo].value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAbierta(false); }
  };

  return (
    <>
      <input ref={ref} role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={mostrar} aria-controls={mostrar ? id : undefined}
        aria-activedescendant={mostrar && activo >= 0 ? `${id}-${activo}` : undefined} autoComplete="off" value={value}
        onChange={(e) => { onChange(e.target.value); setFiltra(true); setActivo(-1); setAbierta(true); }}
        onClick={abrir} onBlur={() => setAbierta(false)} onKeyDown={onKeyDown} className={className} />
      {mostrar && <Panel anchor={ref} id={id} label={label} opciones={visibles} value={value} activo={activo} onActivo={setActivo} onElegir={elegir} onCerrar={() => setAbierta(false)} />}
    </>
  );
};
