import React from 'react';
import { fmtDate } from './contratacionShared';
import type { ColorSemaforo, Tramite } from './semaforo';

const ESTILO: Record<ColorSemaforo, { caja: string; punto: string }> = {
  verde: { caja: 'border-emerald-200 bg-emerald-50 text-emerald-800', punto: 'bg-emerald-500' },
  amarillo: { caja: 'border-amber-200 bg-amber-50 text-amber-800', punto: 'bg-amber-400' },
  rojo: { caja: 'border-rose-200 bg-rose-50 text-rose-700', punto: 'bg-rose-600' },
  gris: { caja: 'border-slate-200 bg-slate-50 text-slate-500', punto: 'bg-slate-400' },
};

// Días hábiles que lleva abierto un trámite, con su color. `prefijo` lo
// nombra donde el contexto no lo dice (ej. "ARL").
export const SemaforoTramite: React.FC<{ tramite: Tramite | null; prefijo?: string }> = ({ tramite: t, prefijo }) => {
  if (!t) return null;
  const { caja, punto } = ESTILO[t.color];
  const detalle = t.dias === null
    ? `${t.nombre}: falta la fecha de ${t.desdeQue.replace(/^la /, '')}.`
    : `${t.nombre}: ${t.dias} ${t.dias === 1 ? 'día hábil' : 'días hábiles'} desde ${t.desdeQue} (${fmtDate(t.desde)}). Semáforo en ${t.color}.`;
  return (
    // relative: sin él, el texto solo para lectores de pantalla se sale de la
    // tabla y ensancha la página en el celular.
    <span title={detalle} className={`relative inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10.5px] font-semibold ${caja}`}>
      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${punto}`} />
      {prefijo ? `${prefijo}: ` : ''}{t.dias === null ? 'Sin fecha' : t.dias === 0 ? 'Hoy' : `${t.dias} ${t.dias === 1 ? 'día' : 'días'}`}
      <span className="sr-only">. {detalle}</span>
    </span>
  );
};
