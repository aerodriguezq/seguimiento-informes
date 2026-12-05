import React from 'react';
import { Calculator } from 'lucide-react';
import { calcularCuentas, fmtDate, fmtPeriodo } from './contratacionShared';

const plural = (n: number) => `${n} ${n === 1 ? 'cuenta' : 'cuentas'}`;

interface PrevisionCuentasProps {
  fechaInicio: string;
  fechaFin: string;
  fechaLiquidacion: string;
  lleva: number | null; // cuentas registradas (null = persona nueva)
}

// Cuántas cuentas de cobro serían según las fechas del contrato. Se calcula
// mientras se escriben las fechas, antes de guardar.
export const PrevisionCuentas: React.FC<PrevisionCuentasProps> = ({ fechaInicio, fechaFin, fechaLiquidacion, lleva }) => {
  const calculo = calcularCuentas(fechaInicio || null, fechaFin || null, fechaLiquidacion || null);
  if (!calculo) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-3 text-xs text-slate-500 sm:col-span-2" aria-label="Cuentas de cobro previstas">
        <Calculator className="mr-1 inline h-3.5 w-3.5" /> Registra la fecha de inicio y la de fin para calcular cuántas cuentas de cobro serían.
      </div>
    );
  }
  const parciales = [
    calculo.diasPrimerMes !== null && `${fmtPeriodo(calculo.desde)} es parcial (${calculo.diasPrimerMes} días)`,
    calculo.diasUltimoMes !== null && `${fmtPeriodo(calculo.hasta)} es parcial (${calculo.diasUltimoMes} días)`,
  ].filter(Boolean);
  return (
    <div className={`space-y-1 rounded-lg border p-3 text-xs sm:col-span-2 ${calculo.liquidada ? 'border-amber-200 bg-amber-50/70' : 'border-blue-100 bg-blue-50/60'}`} aria-label="Cuentas de cobro previstas">
      <p className="flex items-center gap-1.5 font-semibold text-slate-800">
        <Calculator className="h-3.5 w-3.5 text-blue-600" />
        Serían {plural(calculo.total)} de cobro
        <span className="font-normal text-slate-600">({calculo.desde === calculo.hasta ? fmtPeriodo(calculo.desde) : `${fmtPeriodo(calculo.desde)} a ${fmtPeriodo(calculo.hasta)}`})</span>
      </p>
      {calculo.liquidada && (
        <p className="text-amber-800">
          {calculo.porContrato !== null ? `Por contrato serían ${plural(calculo.porContrato)}; ` : ''}con la liquidación anticipada del {fmtDate(fechaLiquidacion)} {calculo.porContrato !== null ? `quedan ${plural(calculo.total)}` : `son ${plural(calculo.total)}`}.
        </p>
      )}
      {parciales.length > 0 && <p className="text-slate-600">{parciales.join(' · ')}.</p>}
      {lleva !== null && (
        <p className={lleva > calculo.total ? 'font-semibold text-rose-700' : 'text-slate-600'}>
          Lleva {lleva} de {calculo.total}{lleva > calculo.total ? ': tiene más cuentas de las previstas.' : lleva === calculo.total ? ': completas.' : `; faltan ${calculo.total - lleva}.`}
        </p>
      )}
    </div>
  );
};
