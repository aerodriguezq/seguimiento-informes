// Datos que pide la plantilla de afiliación a la ARL de trabajadores
// independientes y que no están en el resto de la ficha del contratista. Se
// guardan una sola vez por persona (contratistas.datos_arl, migración 071) y
// sirven para cada afiliación. Módulo puro: lo usan el backend y el navegador.

export const TIPOS_DOCUMENTO_ARL = [
  { value: 'CC', label: 'CC · Cédula de ciudadanía' },
  { value: 'CE', label: 'CE · Cédula de extranjería' },
  { value: 'PT', label: 'PT · Permiso por protección temporal' },
  { value: 'TI', label: 'TI · Tarjeta de identidad' },
  { value: 'CD', label: 'CD · Carné diplomático' },
  { value: 'SC', label: 'SC · Salvoconducto' },
] as const;

export const SEXOS_ARL = [
  { value: 'F', label: 'F · Femenino' },
  { value: 'M', label: 'M · Masculino' },
  { value: 'N', label: 'N · No binario' },
  { value: 'O', label: 'O · Otro' },
  { value: 'T', label: 'T · Transexual' },
] as const;

// Códigos de la hoja "Códigos AFP" de la plantilla.
export const AFPS_ARL = [
  { value: '14', label: 'Colpensiones' },
  { value: '2', label: 'Protección' },
  { value: '3', label: 'Porvenir' },
  { value: '4', label: 'Colfondos' },
  { value: '7', label: 'Skandia (Old Mutual)' },
  { value: '0', label: 'Sin AFP (pensionado o no obligado)' },
] as const;

export interface DatosArl {
  tipoDocumento: string; // '' = CC
  fechaNacimiento: string | null; // YYYY-MM-DD
  sexo: string;
  correo: string;
  direccion: string;
  municipioResidencia: string; // "Municipio, Departamento"
  afp: string;
  // Código de actividad económica a ejecutar (define el riesgo) cuando es
  // distinto al de la empresa contratante. '' = el de la empresa.
  actividadEconomica: string;
}

export const DATOS_ARL_VACIOS: DatosArl = {
  tipoDocumento: '', fechaNacimiento: null, sexo: '', correo: '', direccion: '', municipioResidencia: '', afp: '', actividadEconomica: '',
};

export const CAMPOS_DATOS_ARL = Object.keys(DATOS_ARL_VACIOS) as (keyof DatosArl)[];

// Las novedades de la plantilla se registran como observaciones de la
// persona que empiezan así: con eso se reconocen para no duplicarlas y para
// darlas por subsanadas cuando ya no falta nada.
export const PREFIJO_NOVEDAD_ARL = 'Novedad ARL (plantilla de afiliación):';
export const SUBSANACION_NOVEDAD_ARL = 'Datos completos para la plantilla de afiliación a la ARL.';

// Lo que Positiva devuelve se escribe a mano en la sección ARL y también
// queda como observación de la persona, con este comienzo.
export const PREFIJO_DEVOLUCION_ARL = 'Devuelta por Positiva (ARL):';
export const DOCUMENTO_ARL = { key: 'certArl', label: 'Certificado de afiliación a ARL' } as const;

// Una observación es de la ARL si la dejó la plantilla, si es una devolución
// de Positiva o si señala el certificado de ARL.
export function esObservacionArl(o: { texto: string; documentos: { key?: string }[] }): boolean {
  return o.texto.startsWith(PREFIJO_NOVEDAD_ARL) || o.texto.startsWith(PREFIJO_DEVOLUCION_ARL) || o.documentos.some((doc) => doc?.key === DOCUMENTO_ARL.key);
}

export function textoNovedadArl(faltantes: string[]): string {
  return `${PREFIJO_NOVEDAD_ARL} falta ${faltantes.join(', ')}.`;
}

// El cargo se compara sin tildes, mayúsculas ni espacios de más, para que
// "Profesional  social" y "profesional social" compartan código de ocupación.
export function claveCargo(cargo: string): string {
  return String(cargo ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Empresas a nombre de las cuales se afilia (arl_empresas). Solo un
// administrador las crea o cambia; el nombre es solo para la app, la
// plantilla no lo lleva. Ojo: en la plantilla el encabezado dice tipo de
// contrato 1 administrativo / 2 comercial / 3 civil y naturaleza 1 público /
// 2 privado, pero su hoja "Reglas para cargue" dice 2 civil / 3 comercial y
// 1 privado / 2 público: por eso se guarda el código, no el nombre.
export interface EmpresaArl {
  id: string;
  nombre: string;
  tipoDocumento: string; // AA
  nit: string; // AB, 9 dígitos sin dígito de verificación
  actividadEconomica: string; // W por defecto (define el riesgo), 7 dígitos
  actividadCentroTrabajo: string; // AD, 7 dígitos
  tipoContrato: number | null; // Q
  naturaleza: number | null; // R
  subEmpresa: string; // AC, solo para el NIT 899999061
  suministraTransporte: 'S' | 'N'; // S
  taxista: 'SI' | 'NO'; // AE
  activa: boolean;
}

export const EMPRESA_ARL_VACIA: EmpresaArl = {
  id: '', nombre: '', tipoDocumento: 'NI', nit: '', actividadEconomica: '', actividadCentroTrabajo: '',
  tipoContrato: null, naturaleza: null, subEmpresa: '', suministraTransporte: 'N', taxista: 'NO', activa: true,
};

export const TIPOS_DOCUMENTO_CONTRATANTE = ['NI', 'CC', 'CE', 'CD', 'SC', 'PT'] as const;
export const NIT_CON_SUBEMPRESA = '899999061';

// Lo que le falta a la empresa para poder diligenciar la plantilla.
export function faltantesEmpresa(e: EmpresaArl): string[] {
  const faltan: string[] = [];
  if (!/^\d{9}$/.test(e.nit)) faltan.push('NIT (9 dígitos, sin dígito de verificación)');
  if (!/^\d{7}$/.test(e.actividadEconomica)) faltan.push('actividad económica a ejecutar (7 dígitos)');
  if (!/^\d{7}$/.test(e.actividadCentroTrabajo)) faltan.push('actividad del centro de trabajo (7 dígitos)');
  if (![1, 2, 3].includes(e.tipoContrato ?? 0)) faltan.push('tipo de contrato');
  if (![1, 2].includes(e.naturaleza ?? 0)) faltan.push('naturaleza del contrato');
  if (e.nit === NIT_CON_SUBEMPRESA && !/^\d+$/.test(e.subEmpresa)) faltan.push('sub empresa');
  return faltan;
}

// Estado de cada afiliación de una persona (arl_afiliaciones): se registra
// al descargar la plantilla con ella, y se confirma cuando Positiva la acepta.
export const ESTADOS_AFILIACION = ['Descargada', 'Confirmada', 'Anulada'] as const;
export type EstadoAfiliacion = (typeof ESTADOS_AFILIACION)[number];

export interface AfiliacionArl {
  id: string;
  contratistaId: string;
  empresaId: string | null;
  empresaNombre: string;
  nit: string;
  actividadEconomica: string;
  estado: EstadoAfiliacion;
  descargadaPor: string | null;
  descargadaEn: string;
  confirmadaPor: string | null;
  confirmadaEn: string | null;
}
