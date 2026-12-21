// Plantilla de afiliación a la ARL de trabajadores independientes
// ("Trabajador Independiente.xlsx"). El archivo se descarga tal cual: se
// escriben solo los valores de la hoja DATOS, desde la fila 2, directo en su
// XML; el resto del libro (hojas de referencia, listas, validaciones,
// comentarios) queda idéntico. Las reglas de cada columna son las de la hoja
// "Reglas para cargue" de la misma plantilla.

import JSZip from 'jszip';
import { epsConocida } from '../../../server/contratacion-eps';
import { calcularCuentas, normalizeText } from '../../../server/contratacion-plantilla';
import { AFPS_ARL, NIT_CON_SUBEMPRESA, type DatosArl, type EmpresaArl } from '../../../server/contratacion-arl';

export const PLANTILLA_ARL_URL = '/plantillas/arl-trabajador-independiente.xlsx';
const HOJA_DATOS = 'DATOS';
const PRIMERA_FILA = 2;
const ULTIMA_FILA = 997; // la plantilla trae el formato hasta aquí

// Lo que la plantilla necesita de cada persona (subconjunto de Contratista).
export interface PersonaArl extends Partial<Omit<DatosArl, 'fechaNacimiento'>> {
  fechaNacimiento?: string | null;
  id: string;
  nombres: string;
  apellidos: string;
  cedula: string;
  celular: string;
  cargo: string;
  municipio: string; // donde labora
  eps: string;
  honorarios: number | null;
  fechaInicio: string | null;
  fechaFin: string | null;
}

// ---------------------------------------------------------------- catálogos

export interface Municipio { codigoDepartamento: number; departamento: string; codigoMunicipio: number; municipio: string }

export interface CatalogosArl {
  municipios: Municipio[];
  codigosEps: Map<string, string>; // código -> nombre
  ocupaciones: Map<string, string>; // código (como viene, ej. "2421") -> nombre
  actividades: Map<string, { nombre: string; riesgo: number }>; // código de 7 dígitos
}

const decode = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function rutasDeHojas(zip: JSZip): Promise<Map<string, string>> {
  const workbook = await zip.file('xl/workbook.xml')!.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/\bId="([^"]+)"/)?.[1];
    const target = m[0].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const hojas = new Map<string, string>();
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = m[0].match(/\bname="([^"]+)"/)?.[1];
    const rid = m[0].match(/\br:id="([^"]+)"/)?.[1];
    if (name && rid && targets.has(rid)) hojas.set(decode(name), targets.get(rid)!);
  }
  return hojas;
}

async function textosCompartidos(zip: JSZip): Promise<string[]> {
  const xml = await zip.file('xl/sharedStrings.xml')?.async('string');
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1])).join(''));
}

// Filas de una hoja de referencia como { A: valor, B: valor, ... }.
async function leerHoja(zip: JSZip, ruta: string, compartidos: string[]): Promise<Record<string, string>[]> {
  const xml = await zip.file(ruta)!.async('string');
  const filas: Record<string, string>[] = [];
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const fila: Record<string, string> = {};
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = c[1].match(/\br="([A-Z]+)\d+"/)?.[1];
      if (!col || !c[2]) continue;
      const tipo = c[1].match(/\bt="([^"]+)"/)?.[1];
      const v = c[2].match(/<v>([\s\S]*?)<\/v>/)?.[1];
      if (tipo === 's' && v !== undefined) fila[col] = compartidos[Number(v)] ?? '';
      else if (tipo === 'inlineStr') fila[col] = [...c[2].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1])).join('');
      else if (v !== undefined) fila[col] = decode(v);
    }
    filas.push(fila);
  }
  return filas;
}

export async function leerCatalogos(zip: JSZip): Promise<CatalogosArl> {
  const hojas = await rutasDeHojas(zip);
  const compartidos = await textosCompartidos(zip);
  const hoja = (nombre: string) => {
    const ruta = hojas.get(nombre);
    if (!ruta) throw new Error(`La plantilla no tiene la hoja "${nombre}".`);
    return leerHoja(zip, ruta, compartidos);
  };
  const municipios = (await hoja('DEPARTAMENTOS-MUNICIPIOS')).slice(1)
    .filter((f) => /^\d+$/.test(f.A ?? '') && /^\d+$/.test(f.C ?? '') && f.D)
    .map((f) => ({ codigoDepartamento: Number(f.A), departamento: (f.B ?? '').trim(), codigoMunicipio: Number(f.C), municipio: f.D.trim() }));
  const codigosEps = new Map((await hoja('Códigos EPS')).slice(1).filter((f) => (f.A ?? '').trim()).map((f) => [f.A.trim(), (f.B ?? '').trim()] as [string, string]));
  const ocupaciones = new Map((await hoja('CARGO-OCUPACIÓN')).slice(1).filter((f) => f.A).map((f) => [f.A.trim(), (f.B ?? '').trim()] as [string, string]));
  const actividades = new Map((await hoja('ACTIVIDADES ECONOMICAS')).slice(1)
    .filter((f) => /^\d{7}$/.test((f.C ?? '').trim()))
    .map((f) => [f.C.trim(), { nombre: (f.A ?? '').trim(), riesgo: Number(f.B) }] as [string, { nombre: string; riesgo: number }]));
  return { municipios, codigosEps, ocupaciones, actividades };
}

// ------------------------------------------------------------- validaciones

const sinTildes = (s: string) => s.toUpperCase()
  .replace(/Ñ/g, '\u0001').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0001/g, 'Ñ');

// Nombres y apellidos: mayúsculas, sin tildes ni caracteres especiales.
const limpiarNombre = (s: string) => sinTildes(s).replace(/[^A-ZÑ ]/g, ' ').replace(/\s+/g, ' ').trim();

function partir(texto: string): [string, string] {
  const palabras = limpiarNombre(texto).split(' ').filter(Boolean);
  return [palabras[0] ?? '', palabras.slice(1).join(' ')];
}

const clave = (s: string) => normalizeText(s).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/ d c$/, '');

// "El Carmen de Bolívar, Bolívar" o solo "Carmen de Bolívar". Con varios del
// mismo nombre en distintos departamentos hace falta el departamento.
export function buscarMunicipio(texto: string, municipios: Municipio[]): { municipio: Municipio | null; problema: string | null } {
  if (!texto.trim()) return { municipio: null, problema: 'vacío' };
  const coma = texto.lastIndexOf(',');
  const nombre = clave(coma >= 0 ? texto.slice(0, coma) : texto);
  const depto = coma >= 0 ? clave(texto.slice(coma + 1)) : '';
  const variantes = new Set([nombre, nombre.replace(/^(el|la|los|las) /, '')]);
  let candidatos = municipios.filter((m) => variantes.has(clave(m.municipio)) || variantes.has(clave(m.municipio).replace(/^(el|la|los|las) /, '')));
  if (depto) candidatos = candidatos.filter((m) => clave(m.departamento) === depto || clave(m.departamento).includes(depto) || depto.includes(clave(m.departamento)));
  if (candidatos.length === 1) return { municipio: candidatos[0], problema: null };
  if (candidatos.length === 0) return { municipio: null, problema: 'no está en la lista de municipios de la plantilla' };
  return { municipio: null, problema: 'hay varios con ese nombre; indica el departamento' };
}

const LARGO_DOCUMENTO: Record<string, RegExp> = {
  CC: /^\d{3,10}$/, CE: /^\d{1,7}$/, PT: /^\d{1,8}$/, SC: /^\d{9}$/, TI: /^[0-9A-Z]{10,11}$/, CD: /^[0-9A-Z]{3,11}$/,
};

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Mes comercial de 30 días: meses completos por honorarios y los días sueltos
// del primer y último mes, a prorrata.
export function valorContrato(honorarios: number | null, inicio: string | null, fin: string | null): number | null {
  if (honorarios === null || !inicio || !fin) return null;
  const calc = calcularCuentas(inicio, fin);
  if (!calc) return null;
  let meses = calc.total;
  let dias = 0;
  if (calc.diasPrimerMes !== null) { meses -= 1; dias += Math.min(calc.diasPrimerMes, 30); }
  if (calc.diasUltimoMes !== null) { meses -= 1; dias += Math.min(calc.diasUltimoMes, 30); }
  return Math.round(honorarios * meses + (honorarios / 30) * dias);
}

type Valor = string | number | { fecha: string } | null;

// Cada campo que se puede completar en la sección ARL. Una persona aparece en
// el grupo de cada campo que le falte.
export type CampoArl =
  | 'cedula' | 'apellidos' | 'nombres' | 'fechaNacimiento' | 'sexo' | 'correo' | 'municipioResidencia' | 'direccion'
  | 'celular' | 'codigoOcupacion' | 'eps' | 'afp' | 'fechaInicio' | 'fechaFin' | 'honorarios' | 'municipio' | 'actividadEconomica';

export const CAMPOS_ARL: { campo: CampoArl; label: string }[] = [
  { campo: 'fechaNacimiento', label: 'Fecha de nacimiento' },
  { campo: 'sexo', label: 'Sexo' },
  { campo: 'correo', label: 'Correo electrónico' },
  { campo: 'direccion', label: 'Dirección de residencia' },
  { campo: 'municipioResidencia', label: 'Municipio de residencia' },
  { campo: 'afp', label: 'Fondo de pensiones (AFP)' },
  { campo: 'eps', label: 'EPS' },
  { campo: 'codigoOcupacion', label: 'Código de ocupación del cargo' },
  { campo: 'celular', label: 'Celular' },
  { campo: 'cedula', label: 'Documento de identidad' },
  { campo: 'apellidos', label: 'Apellidos' },
  { campo: 'nombres', label: 'Nombres' },
  { campo: 'municipio', label: 'Municipio donde labora' },
  { campo: 'fechaInicio', label: 'Fecha de inicio del contrato' },
  { campo: 'fechaFin', label: 'Fecha de fin del contrato' },
  { campo: 'honorarios', label: 'Honorarios mensuales' },
  { campo: 'actividadEconomica', label: 'Actividad económica (riesgo)' },
];

export interface Faltante { campo: CampoArl; texto: string }

export interface FilaArl {
  persona: PersonaArl;
  valores: Valor[]; // A..AE
  faltantes: Faltante[]; // vacío = lista para la ARL
}

const hoyIso = () => new Date().toLocaleDateString('en-CA');

export function filaArl(p: PersonaArl, codigoOcupacion: string, catalogos: CatalogosArl, contrato: EmpresaArl, hoy = hoyIso()): FilaArl {
  const falta: Faltante[] = [];
  const tipoDoc = p.tipoDocumento || 'CC';
  const documento = sinTildes(p.cedula).replace(/[^0-9A-Z]/g, '');
  if (!documento) falta.push({ campo: 'cedula', texto: 'número de documento' });
  else if (!(LARGO_DOCUMENTO[tipoDoc] ?? /./).test(documento)) falta.push({ campo: 'cedula', texto: `número de documento con formato de ${tipoDoc}` });

  const [apellido1, apellido2] = partir(p.apellidos);
  const [nombre1, nombre2] = partir(p.nombres);
  if (!apellido1) falta.push({ campo: 'apellidos', texto: 'primer apellido' });
  if (!nombre1) falta.push({ campo: 'nombres', texto: 'primer nombre' });

  const nacimiento = p.fechaNacimiento || '';
  if (!nacimiento) falta.push({ campo: 'fechaNacimiento', texto: 'fecha de nacimiento' });
  else if (nacimiento < '1945-01-01' || nacimiento > '2013-12-31') falta.push({ campo: 'fechaNacimiento', texto: 'fecha de nacimiento entre 1945 y 2013' });

  const sexo = p.sexo || '';
  if (!['F', 'M', 'N', 'O', 'T'].includes(sexo)) falta.push({ campo: 'sexo', texto: 'sexo' });

  const correo = (p.correo || '').trim();
  if (!correo) falta.push({ campo: 'correo', texto: 'correo' });
  else if (!CORREO.test(correo)) falta.push({ campo: 'correo', texto: 'correo válido' });

  const residencia = buscarMunicipio(p.municipioResidencia || '', catalogos.municipios);
  if (!residencia.municipio) falta.push({ campo: 'municipioResidencia', texto: residencia.problema === 'vacío' ? 'municipio de residencia' : `municipio de residencia (${residencia.problema})` });

  const direccion = (p.direccion || '').replace(/\s+/g, ' ').trim();
  if (!direccion) falta.push({ campo: 'direccion', texto: 'dirección' });

  const celular = p.celular.replace(/\D/g, '');
  if (!celular) falta.push({ campo: 'celular', texto: 'celular' });
  else if (celular.length < 7 || celular.length > 10) falta.push({ campo: 'celular', texto: 'celular de 7 a 10 dígitos' });

  const ocupacion = codigoOcupacion.trim();
  if (!ocupacion) falta.push({ campo: 'codigoOcupacion', texto: `código de ocupación del cargo ${p.cargo ? `"${p.cargo}"` : '(sin cargo)'}` });
  else if (!catalogos.ocupaciones.has(ocupacion)) falta.push({ campo: 'codigoOcupacion', texto: `código de ocupación válido para "${p.cargo}"` });

  const eps = epsConocida(p.eps);
  // Primero por la EPS conocida de la app; si no, por el nombre exacto de la
  // hoja "Códigos EPS" (cuando se eligió de esa lista).
  const codigoEps = eps?.codigos.find((c) => catalogos.codigosEps.has(c))
    ?? [...catalogos.codigosEps].find(([, nombre]) => clave(nombre) === clave(p.eps))?.[0]
    ?? null;
  if (!p.eps.trim()) falta.push({ campo: 'eps', texto: 'EPS' });
  else if (!codigoEps) falta.push({ campo: 'eps', texto: `código de la EPS "${p.eps}"` });

  const afp = p.afp ?? '';
  if (!AFPS_ARL.some((a) => a.value === afp)) falta.push({ campo: 'afp', texto: 'AFP' });

  if (!p.fechaInicio) falta.push({ campo: 'fechaInicio', texto: 'fecha de inicio del contrato' });
  else if (p.fechaInicio < '2025-01-01') falta.push({ campo: 'fechaInicio', texto: 'fecha de inicio desde 2025' });
  if (!p.fechaFin) falta.push({ campo: 'fechaFin', texto: 'fecha de fin del contrato' });
  else if (p.fechaInicio && p.fechaFin < p.fechaInicio) falta.push({ campo: 'fechaFin', texto: 'fecha de fin posterior al inicio' });

  const valor = valorContrato(p.honorarios, p.fechaInicio, p.fechaFin);
  if (p.honorarios === null) falta.push({ campo: 'honorarios', texto: 'honorarios' });

  const labora = buscarMunicipio(p.municipio, catalogos.municipios);
  if (!labora.municipio) falta.push({ campo: 'municipio', texto: labora.problema === 'vacío' ? 'municipio donde labora' : `municipio donde labora (${labora.problema})` });

  // La actividad (y con ella el riesgo) es la de la empresa salvo que la
  // persona tenga otra en su ficha.
  const actividad = (p.actividadEconomica || contrato.actividadEconomica || '').trim();
  if (!catalogos.actividades.has(actividad)) falta.push({ campo: 'actividadEconomica', texto: actividad ? `actividad económica ${actividad} (no está en la plantilla)` : 'actividad económica' });

  // La cobertura arranca con el contrato o, si ya empezó, hoy.
  const cobertura = p.fechaInicio ? (p.fechaInicio > hoy ? p.fechaInicio : hoy) : null;
  if (cobertura && p.fechaFin && cobertura > p.fechaFin) falta.push({ campo: 'fechaFin', texto: 'contrato vigente (ya terminó)' });

  const fecha = (iso: string | null) => (iso ? { fecha: iso } : null);
  const valores: Valor[] = [
    tipoDoc, // A
    documento ? (/^\d+$/.test(documento) ? Number(documento) : documento) : null, // B
    apellido1 || null, apellido2 || null, nombre1 || null, nombre2 || null, // C-F
    fecha(nacimiento || null), // G
    sexo || null, // H
    correo || null, // I
    residencia.municipio?.codigoDepartamento ?? null, // J
    residencia.municipio?.codigoMunicipio ?? null, // K
    direccion ? sinTildes(direccion) : null, // L
    celular ? Number(celular) : null, // M
    ocupacion || null, // N
    codigoEps, // O
    afp === '' ? null : Number(afp), // P
    contrato.tipoContrato, // Q
    contrato.naturaleza, // R
    contrato.suministraTransporte, // S
    fecha(p.fechaInicio), // T
    fecha(p.fechaFin), // U
    valor, // V
    catalogos.actividades.has(actividad) ? Number(actividad) : null, // W
    labora.municipio?.codigoDepartamento ?? null, // X
    labora.municipio?.codigoMunicipio ?? null, // Y
    fecha(cobertura), // Z
    contrato.tipoDocumento, // AA
    contrato.nit ? Number(contrato.nit) : null, // AB
    contrato.nit === NIT_CON_SUBEMPRESA && contrato.subEmpresa ? Number(contrato.subEmpresa) : null, // AC: solo para ese NIT
    contrato.actividadCentroTrabajo ? Number(contrato.actividadCentroTrabajo) : null, // AD
    contrato.taxista, // AE
  ];
  return { persona: p, valores, faltantes: falta };
}

// ------------------------------------------------------------------ escritura

const COLUMNAS = Array.from({ length: 31 }, (_, i) => (i < 26 ? String.fromCharCode(65 + i) : `A${String.fromCharCode(65 + i - 26)}`));

const serial = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
};

function celda(ref: string, estilo: string | null, valor: Valor): string {
  const s = estilo ? ` s="${estilo}"` : '';
  if (valor === null || valor === '') return `<c r="${ref}"${s}/>`;
  if (typeof valor === 'number') return `<c r="${ref}"${s}><v>${valor}</v></c>`;
  if (typeof valor === 'object') return `<c r="${ref}"${s}><v>${serial(valor.fecha)}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escape(valor)}</t></is></c>`;
}

const estilos = (fila: string) => new Map([...fila.matchAll(/<c\b[^>]*?\br="([A-Z]+)\d+"[^>]*?>/g)].map((m) => [m[1], m[0].match(/\bs="(\d+)"/)?.[1] ?? null]));

export function escribirDatos(sheetXml: string, filas: Valor[][]): string {
  if (filas.length > ULTIMA_FILA - PRIMERA_FILA + 1) throw new Error(`La plantilla admite hasta ${ULTIMA_FILA - PRIMERA_FILA + 1} personas.`);
  const filaXml = (r: number) => sheetXml.match(new RegExp(`<row\\b[^>]*?\\br="${r}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`));
  const respaldo = filaXml(PRIMERA_FILA + 1);
  const estilosRespaldo = respaldo ? estilos(respaldo[0]) : new Map<string, string | null>();
  let xml = sheetXml;
  filas.forEach((valores, i) => {
    const r = PRIMERA_FILA + i;
    const actual = xml.match(new RegExp(`<row\\b[^>]*?\\br="${r}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`));
    if (!actual) throw new Error(`La plantilla no tiene la fila ${r} de la hoja DATOS.`);
    const apertura = actual[0].match(/^<row\b[^>]*?(?=\/?>)/)![0];
    const propios = estilos(actual[0]);
    const celdas = COLUMNAS.map((col, j) => celda(`${col}${r}`, propios.get(col) ?? estilosRespaldo.get(col) ?? null, valores[j] ?? null)).join('');
    xml = xml.replace(actual[0], () => `${apertura}>${celdas}</row>`);
  });
  return xml;
}

export async function generarPlantillaArl(plantilla: ArrayBuffer, filas: FilaArl[]): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(plantilla);
  const ruta = (await rutasDeHojas(zip)).get(HOJA_DATOS);
  if (!ruta) throw new Error('La plantilla no tiene la hoja DATOS.');
  const xml = await zip.file(ruta)!.async('string');
  zip.file(ruta, escribirDatos(xml, filas.map((f) => f.valores)));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

let cargada: Promise<{ buffer: ArrayBuffer; catalogos: CatalogosArl }> | null = null;

// Se baja una vez por sesión del navegador.
export function cargarPlantilla(): Promise<{ buffer: ArrayBuffer; catalogos: CatalogosArl }> {
  cargada ??= bajarPlantilla().catch((err) => { cargada = null; throw err; });
  return cargada;
}

async function bajarPlantilla(): Promise<{ buffer: ArrayBuffer; catalogos: CatalogosArl }> {
  const response = await fetch(PLANTILLA_ARL_URL);
  if (!response.ok) throw new Error('No fue posible cargar la plantilla de la ARL.');
  const buffer = await response.arrayBuffer();
  return { buffer, catalogos: await leerCatalogos(await JSZip.loadAsync(buffer)) };
}
