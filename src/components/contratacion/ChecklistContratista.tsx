import React, { useState } from 'react';
import { CheckSquare, Receipt } from 'lucide-react';
import { CHECKLIST_CONTRATISTA, ChecklistKey, Contratista, ESTADOS_CUENTA, ESTADO_STYLE, calcularCuentas, contratacionRequest, fmtDate } from './contratacionShared';

// Cuántos puntos del checklist tiene marcados la persona.
export const avanceChecklist = (c: Pick<Contratista, 'checklist'>) =>
  CHECKLIST_CONTRATISTA.filter((punto) => c.checklist?.[punto.key]).length;

// Las que debe tener según las fechas del contrato (null si faltan fechas).
export const cuentasPrevistas = (c: Pick<Contratista, 'fechaInicio' | 'fechaFin' | 'fechaLiquidacion'>) =>
  calcularCuentas(c.fechaInicio, c.fechaFin, c.fechaLiquidacion)?.total ?? null;

// "2 cuentas" y cuántas hay en cada estado, en el orden del proceso.
export const conteoCuentas = (c: Pick<Contratista, 'cuentas'>) =>
  ESTADOS_CUENTA.map((estado) => ({ estado, total: c.cuentas.filter((cuenta) => cuenta.estado === estado).length })).filter((x) => x.total > 0);

interface ChecklistContratistaProps {
  contratista: Contratista;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}

// Checklist de la persona: cada punto se guarda al marcarlo, con quién y cuándo.
// Debajo, cuántas cuentas de cobro lleva (se cuenta solo).
export const ChecklistContratista: React.FC<ChecklistContratistaProps> = ({ contratista, canEdit, onChanged }) => {
  // Mientras se guarda, la casilla ya muestra el valor nuevo.
  const [guardando, setGuardando] = useState<{ item: ChecklistKey; hecho: boolean } | null>(null);
  const [error, setError] = useState('');
  const marcadoDe = (item: ChecklistKey) => (guardando?.item === item ? guardando.hecho : Boolean(contratista.checklist?.[item]));
  const hechos = CHECKLIST_CONTRATISTA.filter((punto) => marcadoDe(punto.key)).length;
  const cuentas = contratista.cuentas.length;
  const previstas = cuentasPrevistas(contratista);

  const marcar = async (item: ChecklistKey, hecho: boolean) => {
    setGuardando({ item, hecho });
    setError('');
    try {
      await contratacionRequest('PATCH', {}, { kind: 'contratacionChecklist', data: { contratistaId: Number(contratista.id), item, hecho } });
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No fue posible guardar el checklist.');
    } finally {
      setGuardando(null);
    }
  };

  return (
    <section className="space-y-3" aria-label="Checklist del contratista">
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500"><CheckSquare className="h-3.5 w-3.5" /> Checklist</h4>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${hechos === CHECKLIST_CONTRATISTA.length ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
          {hechos} de {CHECKLIST_CONTRATISTA.length}
        </span>
      </div>

      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {CHECKLIST_CONTRATISTA.map((punto) => {
          const marcado = contratista.checklist?.[punto.key];
          return (
            <li key={punto.key}>
              <label className={`flex items-start gap-3 px-3 py-2.5 ${canEdit ? 'cursor-pointer hover:bg-slate-50' : ''}`}>
                <input type="checkbox" checked={marcadoDe(punto.key)} disabled={!canEdit || guardando !== null}
                  onChange={(e) => void marcar(punto.key, e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-600" />
                <span className="min-w-0">
                  <span className={`block text-xs font-semibold ${marcado ? 'text-slate-800' : 'text-slate-600'}`}>{punto.label}</span>
                  <span className="block text-[11px] text-slate-500">
                    {guardando?.item === punto.key ? 'Guardando…' : marcado ? `Marcado${marcado.nombre || marcado.por ? ` por ${marcado.nombre || marcado.por}` : ''} el ${fmtDate(marcado.en)}` : 'Pendiente'}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
        <li className="flex items-start gap-3 px-3 py-2.5" aria-label="Cuentas de cobro que lleva">
          <Receipt className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-slate-800">
              {previstas === null ? `Lleva ${cuentas} ${cuentas === 1 ? 'cuenta' : 'cuentas'} de cobro` : `Lleva ${cuentas} de ${previstas} cuentas de cobro`}
            </span>
            {previstas === null && <span className="block text-[11px] text-slate-500">Con la fecha de inicio y la de fin del contrato se calcula cuántas serían.</span>}
            {cuentas > 0 && (
              <span className="mt-1 flex flex-wrap gap-1">
                {conteoCuentas(contratista).map(({ estado, total }) => (
                  <span key={estado} className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${ESTADO_STYLE[estado] ?? ''}`}>{total} {estado}</span>
                ))}
              </span>
            )}
          </span>
        </li>
      </ul>
      {error && <p className="text-xs text-rose-700" role="alert">{error}</p>}
    </section>
  );
};
