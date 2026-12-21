import React from 'react';
import { AlertTriangle, Calculator, Check, HelpCircle } from 'lucide-react';
import type { RevisionIbc } from '../../../server/contratacion-ibc';

const pesos = (valor: number | null | undefined) => (valor === null || valor === undefined ? '—' : `$${Math.round(valor).toLocaleString('es-CO')}`);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (periodo: string) => `${MESES[Number(periodo.slice(5, 7)) - 1]} ${periodo.slice(0, 4)}`;

const ESTADOS = {
  ok: { etiqueta: 'Correcto', clase: 'border-emerald-200 bg-emerald-50 text-emerald-800', Icono: Check },
  corregir: { etiqueta: 'Corregir', clase: 'border-rose-200 bg-rose-50 text-rose-800', Icono: AlertTriangle },
  sin_dato: { etiqueta: 'Revisar a mano', clase: 'border-amber-200 bg-amber-50 text-amber-800', Icono: HelpCircle },
} as const;

// IBC de la planilla frente al contrato: lo pagado, lo que exige el contrato
// (40% de los honorarios, con piso de 1 SMMLV y tope de 25, por los días del
// mes) y si hay que pedir corrección. El cálculo va a la vista para que quien
// revisa pueda comprobarlo.
export const IbcPlanilla: React.FC<{ ibc: RevisionIbc | null }> = ({ ibc }) => {
  if (!ibc) return null;
  const estado = ESTADOS[ibc.estado];
  const { calculo } = ibc;
  return (
    <div className="mt-2.5 rounded-md border border-slate-200 bg-white px-2.5 py-2" aria-label="IBC de la planilla frente al contrato">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h6 className="flex items-center gap-1.5 text-xs font-semibold text-slate-700"><Calculator className="h-3.5 w-3.5 text-slate-400" /> IBC de la planilla</h6>
        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${estado.clase}`}>
          <estado.Icono className="h-3 w-3" /> {estado.etiqueta}
        </span>
      </div>
      <dl className="mt-1.5 grid grid-cols-3 gap-2 text-xs">
        <div>
          <dt className="text-[11px] text-slate-500">IBC pagado</dt>
          <dd className="font-semibold text-slate-800">{pesos(ibc.pagado)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-500">IBC esperado</dt>
          <dd className="font-semibold text-slate-800">{pesos(calculo?.esperado)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-500">Diferencia</dt>
          <dd className={`font-semibold ${ibc.diferencia === null ? 'text-slate-800' : ibc.estado === 'corregir' ? 'text-rose-700' : 'text-slate-800'}`}>
            {ibc.diferencia === null ? '—' : `${ibc.diferencia > 0 ? '+' : ibc.diferencia < 0 ? '−' : ''}${pesos(Math.abs(ibc.diferencia))}`}
          </dd>
        </div>
      </dl>
      <p className={`mt-1.5 text-[11px] ${ibc.estado === 'corregir' ? 'font-medium text-rose-800' : 'text-slate-600'}`}>{ibc.motivo}</p>
      {calculo && (
        <details className="mt-1 text-[11px] text-slate-600">
          <summary className="cursor-pointer select-none text-slate-500 hover:text-slate-700">Cómo se calculó ({nombreMes(calculo.periodo)})</summary>
          <ul className="mt-1 space-y-0.5 pl-1">
            <li>Honorarios mensuales: {pesos(calculo.honorarios)}{calculo.dias < 30 ? ` · ${calculo.dias} de 30 días en el mes` : ''}</li>
            <li>40% de los honorarios{calculo.dias < 30 ? ' por los días' : ''}: {pesos(calculo.base40)}</li>
            <li>Piso, 1 salario mínimo{calculo.dias < 30 ? ' por los días' : ''} ({pesos(calculo.smmlv)}{calculo.smmlvProvisional ? ', valor acordado; confirmar con el decreto' : ''}): {pesos(calculo.piso)}</li>
            <li>Tope, 25 salarios mínimos{calculo.dias < 30 ? ' por los días' : ''}: {pesos(calculo.tope)}</li>
            <li className="font-medium text-slate-700">
              IBC esperado: {pesos(calculo.esperado)}{calculo.regla === 'piso' ? ' (el 40% queda por debajo del salario mínimo)' : calculo.regla === 'tope' ? ' (el 40% pasa el tope)' : ''}
            </li>
            <li className="text-slate-500">Base mínima según la Ley 2277 de 2022, art. 89: pagar sobre un IBC mayor está permitido; menor, no.</li>
          </ul>
        </details>
      )}
    </div>
  );
};
