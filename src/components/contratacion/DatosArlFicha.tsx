import React, { useEffect, useMemo, useState } from 'react';
import { AFPS_ARL, DatosArl, EMPRESA_ARL_VACIA, SEXOS_ARL, TIPOS_DOCUMENTO_ARL } from '../../../server/contratacion-arl';
import { CampoArl, CatalogosArl, Faltante, PersonaArl, buscarMunicipio, cargarPlantilla, filaArl } from './plantillaArl';
import { Field, INPUT } from './contratacionFields';
import type { FichaTab } from './ContratistaDrawer';

export type CampoDatosArl = keyof DatosArl;

// En qué pestaña de la ficha de Personal se llena cada dato de la plantilla.
// El código de ocupación no está: se define por cargo, en la sección ARL.
export const PESTANA_DE_CAMPO: Record<Exclude<CampoArl, 'codigoOcupacion'>, FichaTab> = {
  cedula: 'datos', apellidos: 'datos', nombres: 'datos', celular: 'datos', eps: 'datos', municipio: 'datos', honorarios: 'datos',
  fechaInicio: 'contratacion', fechaFin: 'contratacion',
  fechaNacimiento: 'arl', sexo: 'arl', correo: 'arl', direccion: 'arl', municipioResidencia: 'arl', afp: 'arl', actividadEconomica: 'arl',
};

export const pestanaDe = (campo: CampoArl | undefined): FichaTab => (campo && campo !== 'codigoOcupacion' ? PESTANA_DE_CAMPO[campo] : 'arl');

interface DatosArlFichaProps {
  form: Record<CampoDatosArl, string>;
  persona: PersonaArl; // con lo que se va escribiendo en toda la ficha
  onChange: (campo: CampoDatosArl, valor: string) => void;
  onIrA: (tab: FichaTab) => void;
}

// Pestaña "Datos ARL" de la ficha: lo que pide Positiva y no está en las
// otras pestañas. Nada bloquea el guardado: lo que falte queda señalado aquí
// y en la sección ARL.
export const DatosArlFicha: React.FC<DatosArlFichaProps> = ({ form, persona, onChange, onIrA }) => {
  const [catalogos, setCatalogos] = useState<CatalogosArl | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let vigente = true;
    cargarPlantilla()
      .then((p) => { if (vigente) setCatalogos(p.catalogos); })
      .catch(() => { if (vigente) setError('No fue posible cargar las listas de Positiva (municipios y actividades). Cierra la ficha y vuelve a abrirla.'); });
    return () => { vigente = false; };
  }, []);

  // Sin empresa ni código de ocupación: esos dos no son de la persona.
  const faltantes: Faltante[] = catalogos
    ? filaArl(persona, '', catalogos, EMPRESA_ARL_VACIA).faltantes.filter((f) => f.campo !== 'codigoOcupacion' && (f.campo !== 'actividadEconomica' || Boolean(form.actividadEconomica)))
    : [];
  const falta = (campo: CampoArl) => {
    const textos = faltantes.filter((f) => f.campo === campo).map((f) => f.texto);
    return textos.length ? <span className="block text-[11px] font-semibold text-amber-700">Falta: {textos.join('; ')}</span> : null;
  };
  const enOtras = ([['datos', 'Datos personales'], ['contratacion', 'Proceso de contratación']] as [FichaTab, string][])
    .map(([tab, label]) => ({ tab, label, textos: faltantes.filter((f) => pestanaDe(f.campo) === tab).map((f) => f.texto) }))
    .filter((g) => g.textos.length > 0);
  const actividad = catalogos?.actividades.get(form.actividadEconomica);

  return (
    <>
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700 sm:col-span-2" role="alert">{error}</p>}
      <Field label="Tipo de documento">
        <select value={form.tipoDocumento || 'CC'} onChange={(e) => onChange('tipoDocumento', e.target.value === 'CC' ? '' : e.target.value)} className={INPUT}>
          {TIPOS_DOCUMENTO_ARL.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Field>
      <Field label="Fecha de nacimiento">
        <input type="date" min="1945-01-01" max="2013-12-31" value={form.fechaNacimiento} onChange={(e) => onChange('fechaNacimiento', e.target.value)} className={INPUT} />
        {falta('fechaNacimiento')}
      </Field>
      <Field label="Sexo">
        <select value={form.sexo} onChange={(e) => onChange('sexo', e.target.value)} className={INPUT}>
          <option value="">Elegir…</option>
          {SEXOS_ARL.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {falta('sexo')}
      </Field>
      <Field label="Correo electrónico">
        <input type="email" value={form.correo} onChange={(e) => onChange('correo', e.target.value)} className={INPUT} />
        {falta('correo')}
      </Field>
      <Field label="Dirección de residencia" wide>
        <input value={form.direccion} placeholder="Calle 10 # 5-20, barrio" onChange={(e) => onChange('direccion', e.target.value)} className={INPUT} />
        {falta('direccion')}
      </Field>
      <div className="space-y-1 sm:col-span-2">
        <span className="text-[11px] font-semibold text-slate-600">Municipio de residencia</span>
        {catalogos
          ? <MunicipioSelect value={form.municipioResidencia} catalogos={catalogos} onChange={(v) => onChange('municipioResidencia', v)} />
          : <p className="text-[11px] text-slate-500">{error ? form.municipioResidencia || '—' : 'Cargando la lista de municipios…'}</p>}
        {falta('municipioResidencia')}
      </div>
      <Field label="Fondo de pensiones (AFP)">
        <select value={form.afp} onChange={(e) => onChange('afp', e.target.value)} className={INPUT}>
          <option value="">Elegir…</option>
          {AFPS_ARL.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {falta('afp')}
      </Field>
      <Field label="Actividad económica propia (riesgo)">
        <input inputMode="numeric" maxLength={7} value={form.actividadEconomica} placeholder="Vacío = la de la empresa" onChange={(e) => onChange('actividadEconomica', e.target.value.replace(/\D/g, ''))} className={INPUT} />
        {falta('actividadEconomica') ?? <span className="block text-[11px] text-slate-500">{actividad ? `Riesgo ${actividad.riesgo} · ${actividad.nombre}` : 'Solo si es distinta a la de la empresa contratante (7 dígitos).'}</span>}
      </Field>
      {enOtras.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 sm:col-span-2">
          <p className="font-semibold">La plantilla de Positiva también necesita datos de otras pestañas:</p>
          {enOtras.map((g) => (
            <p key={g.tab}>
              {/* Es un enlace y no un botón para que sirva también en modo de solo lectura. */}
              <a href={`#${g.tab}`} onClick={(e) => { e.preventDefault(); onIrA(g.tab); }} className="font-semibold text-blue-700 hover:underline">{g.label}</a>: {g.textos.join(', ')}.
            </p>
          ))}
        </div>
      )}
    </>
  );
};

// Departamento y municipio de la hoja DEPARTAMENTOS-MUNICIPIOS; se guarda
// como "MUNICIPIO, DEPARTAMENTO".
const MunicipioSelect: React.FC<{ value: string; catalogos: CatalogosArl; onChange: (v: string) => void }> = ({ value, catalogos, onChange }) => {
  const actual = buscarMunicipio(value, catalogos.municipios).municipio;
  const [depto, setDepto] = useState(actual ? String(actual.codigoDepartamento) : '');
  const deptos = useMemo(() => [...new Map<number, string>(catalogos.municipios.map((m) => [m.codigoDepartamento, m.departamento])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es')), [catalogos]);
  const municipios = catalogos.municipios.filter((m) => String(m.codigoDepartamento) === depto).sort((a, b) => a.municipio.localeCompare(b.municipio, 'es'));
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <select value={depto} onChange={(e) => { setDepto(e.target.value); onChange(''); }} className={INPUT} aria-label="Departamento de residencia">
        <option value="">Departamento…</option>
        {deptos.map(([codigo, nombre]) => <option key={codigo} value={codigo}>{nombre}</option>)}
      </select>
      <select value={actual && String(actual.codigoDepartamento) === depto ? `${actual.municipio}, ${actual.departamento}` : ''} disabled={!depto} onChange={(e) => onChange(e.target.value)} className={INPUT} aria-label="Municipio de residencia">
        <option value="">Municipio…</option>
        {municipios.map((m) => <option key={m.codigoMunicipio} value={`${m.municipio}, ${m.departamento}`}>{m.municipio}</option>)}
      </select>
    </div>
  );
};
