// EPS de Colombia: cómo reconocerlas en el texto de una planilla (OCR) y cómo
// escribir la de la persona para que los portales de los operadores de PILA
// la encuentren. Módulo puro: lo usan el backend y el navegador.
//
// Los códigos son los de la Superintendencia de Salud, los mismos que traen
// las planillas ("EPS002-SALUD TOTAL") y las opciones de ACH SOI
// ("EPS002 - SALUD TOTAL", vistas en su formulario real el 2026-12-14): por
// código se elige la opción correcta aunque el nombre esté escrito distinto.

import { normalizeText } from './contratacion-plantilla.js';

export interface Eps {
  nombre: string; // como se guarda en la ficha del contratista
  codigos: string[]; // el primero es el del régimen contributivo (el de los independientes)
  claves: RegExp[]; // sobre texto normalizado (minúsculas, sin tildes ni puntos)
  soi: string | null; // la opción EXACTA de ACH SOI (OPCIONES_EPS_SOI); null si SOI no la tiene
}

// Las opciones de EPS del formulario "Certificado de aportes" de ACH SOI, tal
// cual se ven (formulario real del 2026-12-14, confirmado con capturas del
// 2026-12-17). En el HTML algunas traen dos espacios seguidos ("EPS037 -  NUEVA
// E.P.S"): se comparan con los espacios colapsados, como las muestra Chrome.
export const OPCIONES_EPS_SOI = [
  'NO APORTA A SALUD',
  'CCFC20 - SUBS COMFACHOCO',
  'CCFC33 - EPS FAMILIAR DE COLOMBIA SAS',
  'CCFC50 - SUBS COMFAORIENTE',
  'CCFC55 - PROTEGER EPS S.A.S',
  'EAS016 - EMPRESAS PUBLICAS DE MEDELLIN',
  'EAS027 - FONDO DE PASIVO SOCIAL DE FERROCARRILES',
  'EPS001-ALIANSALUD EPS SA.',
  'EPS002 - SALUD TOTAL',
  'EPS005 - SANITAS S.A.',
  'EPS008 - COMPENSAR',
  'EPS010 - SURAMERICANA DE SERVICIOS DE SALUD',
  'EPS012 - COMFENALCO VALLE E.P.S',
  'EPS017 - FAMISANAR',
  'EPS018 - S.O.S. E.P.S',
  'EPS035 - REDSALUD',
  'EPS037 - NUEVA E.P.S',
  'EPS040 - SAVIA SALUD EPS',
  'EPS041- NUEVA EPS CM',
  'EPS042 - COOSALUD ESS',
  'EPS046-SALUD MIA EPS',
  'EPS047 - SALUD BOLIVAR EPS',
  'EPSC25 - SUBS CAPRESOCA EPS',
  'EPSC34 - SUBS CAPITAL SALUD EPSS',
  'EPSC49 - FUNDACIÓN SALUD MÍA EPS',
  'EPSIC1 - SUBS DUSAKAWI',
  'EPSIC3 - SUBS ASOC. INDIG. DEL CAUCA A.I.C',
  'EPSIC4 - SUBS ANAS WAYUU EPS',
  'EPSIC5 - SUBS MALLAMAS EPSI',
  'EPSIC6 - SUBS PIJAOSALUD EPSI',
  'ESSC07 - SUBS ASOC. MUT. SER EMPRESA SOL. ESS',
  'ESSC18 - EMSSANAR S.A.S.',
  'ESSC24 - SUBS COOSALUD ESS',
  'ESSC62-ASMET SALUD EPS',
  'MIN001 - ADRES',
  'MIN002 - ADRES - RÉGIMEN EXCEPCIÓN',
  'MIN004 - ADRES - CONTRIBUCIÓN SOLIDARIA',
  'MUTUAL SER EPS-S',
  'RES005-UNIVERSIDAD DEL ATLANTICO',
  'RES006-UNIVERSIDAD INDUSTRIAL DE SANTANDER',
  'RES007-UNIVERSIDAD DEL VALLE',
  'RES008-UNIVERSIDAD NACIONAL DE COLOMBIA',
  'RES009-UNIVERSIDAD DE CAUCA',
  'RES010-UNIVERSIDAD DE CARTAGENA',
  'RES011-UNIVERSIDAD DE ANTIOQUIA',
  'RES012-UNIVERSIDAD DE CORDOBA',
  'RES013-UNIVERSIDAD DE NARIÑO',
  'RES014-UNIVERSIDAD PEDAGOGICA Y TECNOLOGICA DE COLOMBIA - UPTC',
];

// Los independientes cotizan en el régimen contributivo: cuando SOI tiene la
// opción contributiva y la subsidiada ("SUBS ..."), va la contributiva.

export const EPS: Eps[] = [
  { nombre: 'Salud Total', codigos: ['EPS002'], claves: [/salud total/], soi: 'EPS002 - SALUD TOTAL' },
  { nombre: 'Sura', codigos: ['EPS010'], claves: [/suramericana/, /\beps sura\b/, /^sura$/], soi: 'EPS010 - SURAMERICANA DE SERVICIOS DE SALUD' },
  { nombre: 'Nueva EPS', codigos: ['EPS037', 'EPS041'], claves: [/nueva eps/], soi: 'EPS037 - NUEVA E.P.S' },
  { nombre: 'Sanitas', codigos: ['EPS005'], claves: [/sanitas/], soi: 'EPS005 - SANITAS S.A.' },
  { nombre: 'Compensar', codigos: ['EPS008'], claves: [/compensar/], soi: 'EPS008 - COMPENSAR' },
  { nombre: 'Famisanar', codigos: ['EPS017'], claves: [/famisanar/], soi: 'EPS017 - FAMISANAR' },
  { nombre: 'Coosalud', codigos: ['EPS042', 'ESSC24'], claves: [/coosalud/], soi: 'EPS042 - COOSALUD ESS' },
  { nombre: 'Mutual Ser', codigos: ['EPS048', 'ESSC07'], claves: [/mutual ser/, /mut ser/], soi: 'MUTUAL SER EPS-S' },
  { nombre: 'Aliansalud', codigos: ['EPS001'], claves: [/aliansalud/], soi: 'EPS001-ALIANSALUD EPS SA.' },
  { nombre: 'SOS', codigos: ['EPS018'], claves: [/\bs ?o ?s eps\b/, /servicio occidental de salud/, /^sos$/], soi: 'EPS018 - S.O.S. E.P.S' },
  { nombre: 'Comfenalco Valle', codigos: ['EPS012'], claves: [/comfenalco valle/], soi: 'EPS012 - COMFENALCO VALLE E.P.S' },
  { nombre: 'Savia Salud', codigos: ['EPS040'], claves: [/savia salud/], soi: 'EPS040 - SAVIA SALUD EPS' },
  { nombre: 'Salud Mía', codigos: ['EPS046', 'EPSC49'], claves: [/salud mia/], soi: 'EPS046-SALUD MIA EPS' },
  { nombre: 'Salud Bolívar', codigos: ['EPS047'], claves: [/salud bolivar/], soi: 'EPS047 - SALUD BOLIVAR EPS' },
  { nombre: 'Capital Salud', codigos: ['EPSC34'], claves: [/capital salud/], soi: 'EPSC34 - SUBS CAPITAL SALUD EPSS' },
  { nombre: 'Emssanar', codigos: ['ESSC18'], claves: [/emssanar/], soi: 'ESSC18 - EMSSANAR S.A.S.' },
  { nombre: 'Asmet Salud', codigos: ['ESSC62'], claves: [/asmet salud/], soi: 'ESSC62-ASMET SALUD EPS' },
  { nombre: 'Cajacopi', codigos: ['CCF055'], claves: [/cajacopi/], soi: null },  // no está en la lista de ACH SOI
  { nombre: 'Familiar de Colombia', codigos: ['CCFC33'], claves: [/familiar de colombia/], soi: 'CCFC33 - EPS FAMILIAR DE COLOMBIA SAS' },
  { nombre: 'Capresoca', codigos: ['EPSC25'], claves: [/capresoca/], soi: 'EPSC25 - SUBS CAPRESOCA EPS' },
  { nombre: 'Comfachocó', codigos: ['CCFC20'], claves: [/comfachoco/], soi: 'CCFC20 - SUBS COMFACHOCO' },
  { nombre: 'Comfaoriente', codigos: ['CCFC50'], claves: [/comfaoriente/], soi: 'CCFC50 - SUBS COMFAORIENTE' },
  { nombre: 'Dusakawi', codigos: ['EPSIC1'], claves: [/dusakawi/], soi: 'EPSIC1 - SUBS DUSAKAWI' },
  { nombre: 'Anas Wayuu', codigos: ['EPSIC4'], claves: [/anas wayuu/], soi: 'EPSIC4 - SUBS ANAS WAYUU EPS' },
  { nombre: 'Mallamas', codigos: ['EPSIC5'], claves: [/mallamas/], soi: 'EPSIC5 - SUBS MALLAMAS EPSI' },
  { nombre: 'Pijaos Salud', codigos: ['EPSIC6'], claves: [/pijao ?salud/], soi: 'EPSIC6 - SUBS PIJAOSALUD EPSI' },
  { nombre: 'Redsalud', codigos: ['EPS035'], claves: [/redsalud/], soi: 'EPS035 - REDSALUD' },
  { nombre: 'Proteger EPS', codigos: ['CCFC55'], claves: [/proteger eps/], soi: 'CCFC55 - PROTEGER EPS S.A.S' },
  { nombre: 'AIC', codigos: ['EPSIC3'], claves: [/indig(ena)? del cauca/], soi: 'EPSIC3 - SUBS ASOC. INDIG. DEL CAUCA A.I.C' },
  { nombre: 'EPM', codigos: ['EAS016'], claves: [/empresas publicas de medellin/], soi: 'EAS016 - EMPRESAS PUBLICAS DE MEDELLIN' },
  { nombre: 'Ferrocarriles Nacionales', codigos: ['EAS027'], claves: [/pasivo social de ferrocarriles/], soi: 'EAS027 - FONDO DE PASIVO SOCIAL DE FERROCARRILES' },
];

const limpio = (texto: string) => normalizeText(texto).replace(/[.]/g, '').replace(/\s+/g, ' ');

// Los códigos de administradora de salud que aparecen en un texto
// ("EPS002", "ESSC07", "CCFC33"...). El OCR a veces lee el cero como la
// letra O ("ESSCO7"): en la parte final, la de los dígitos, se corrige.
function codigosEnTexto(texto: string): string[] {
  const crudos = texto.toUpperCase().match(/\b(?:EPS|ESS|CCF|EAS)[A-Z0-9]{1,5}\b/g) ?? [];
  return crudos
    .map((codigo) => codigo.slice(0, 3) + codigo.slice(3).replace(/O(?=[0-9O]*$)/g, '0'))
    .filter((codigo) => /^(?:EPS|ESS|CCF|EAS)[A-Z]{0,2}\d{1,3}$/.test(codigo));
}

// La EPS que escribió la persona en la ficha ("salud total", "EPS SURA",
// "Nueva E.P.S."), o null si no es ninguna conocida.
export function epsConocida(nombre: string): Eps | null {
  const texto = limpio(nombre);
  if (!texto) return null;
  return EPS.find((eps) => eps.claves.some((re) => re.test(texto)) || limpio(eps.nombre) === texto) ?? null;
}

// Las EPS que aparecen en una planilla. Se buscan por código (EPS002) y por
// nombre; "ARL SURA" no cuenta como la EPS Sura.
export function epsEnTexto(textoOcr: string): Eps[] {
  const texto = limpio(textoOcr).replace(/\barl sura\b/g, ' ');
  const codigos = new Set(codigosEnTexto(textoOcr));
  return EPS.filter((eps) => eps.codigos.some((c) => codigos.has(c)) || eps.claves.filter((re) => !re.source.startsWith('^')).some((re) => re.test(texto)));
}

// La EPS de la planilla si es una sola (si aparecen dos, no se adivina).
export function epsDePlanilla(textoOcr: string): string | null {
  const encontradas = epsEnTexto(textoOcr);
  return encontradas.length === 1 ? encontradas[0].nombre : null;
}

const espacios = (texto: string) => texto.replace(/\s+/g, ' ').trim();

// Códigos de administradora que en la lista de ACH SOI no llevan el código
// adelante: la contributiva de Mutual Ser se ve como "MUTUAL SER EPS-S".
const OPCION_SOI_SIN_CODIGO: Record<string, string> = { EPS048: 'MUTUAL SER EPS-S' };

// La opción de ACH SOI con ese código de administradora ("ESSC07" →
// "ESSC07 - SUBS ASOC. MUT. SER EMPRESA SOL. ESS"), o null.
export function opcionSoiDeCodigo(codigo: string): string | null {
  const buscado = codigo.toUpperCase().trim();
  if (OPCION_SOI_SIN_CODIGO[buscado]) return OPCION_SOI_SIN_CODIGO[buscado];
  return OPCIONES_EPS_SOI.find((opcion) => opcion.match(/^([A-Z]{3,5}\d{1,3})\s*-/)?.[1] === buscado) ?? null;
}

// Los códigos de administradora de salud que se conocen: los de la lista de
// ACH SOI y los del catálogo de EPS. Solo esos cuentan al leer la planilla,
// para no confundir con otro texto que se parezca a un código.
const CODIGOS_CONOCIDOS = new Set([
  ...Object.keys(OPCION_SOI_SIN_CODIGO),
  ...OPCIONES_EPS_SOI.map((opcion) => opcion.match(/^([A-Z]{3,5}\d{1,3})\s*-/)?.[1]).filter((codigo): codigo is string => Boolean(codigo)),
  ...EPS.flatMap((eps) => eps.codigos),
]);

// El código de la administradora de salud a la que se pagó, tal cual lo trae
// la planilla ("ESSC07-ASOC. MUT. SER EMPRESA" → "ESSC07"). Es la llave para
// buscar la EPS en ACH SOI: Mutual Ser, Coosalud, Nueva EPS... tienen
// opciones distintas por régimen, y el certificado filtra por la exacta.
// Solo si es uno solo (con dos códigos distintos no se adivina).
export function codigoEpsDePlanilla(textoOcr: string): string | null {
  const codigos = new Set(codigosEnTexto(textoOcr).filter((codigo) => CODIGOS_CONOCIDOS.has(codigo)));
  return codigos.size === 1 ? [...codigos][0] : null;
}

// La opción EXACTA de ACH SOI a la que se pagó la salud, según el código de
// la administradora que trae la planilla. null si no trae uno solo o si ACH
// SOI no tiene ese código.
export function epsSoiDePlanilla(textoOcr: string): string | null {
  const codigo = codigoEpsDePlanilla(textoOcr);
  return codigo ? opcionSoiDeCodigo(codigo) : null;
}

// La EPS del catálogo que tiene ese código de administradora, o null.
export function epsDeCodigo(codigo: string): Eps | null {
  const buscado = codigo.toUpperCase().trim();
  return EPS.find((eps) => eps.codigos.includes(buscado)) ?? null;
}

// La opción exacta de ACH SOI para la EPS de la persona: la del catálogo o,
// si en la ficha ya está escrita igual que en SOI, esa misma. null si no hay.
export function opcionEpsSoi(nombre: string): string | null {
  const escrita = espacios(nombre).toUpperCase();
  const igual = OPCIONES_EPS_SOI.find((opcion) => opcion.toUpperCase() === escrita);
  if (igual) return igual;
  return epsConocida(nombre)?.soi ?? null;
}

// Lo que el userscript de ACH SOI necesita para elegir la opción: el código
// de la administradora que trae la planilla (epsCodigoPlanilla, la llave
// principal), el nombre EXACTO de la opción (epsSoi) y, de respaldo, los
// códigos y el nombre.
export function datosEpsParaPortal(nombre: string, codigoPlanilla?: string | null): { eps: string; epsCodigos: string[]; epsSoi: string | null; epsCodigoPlanilla: string | null } {
  const codigo = codigoPlanilla ? codigoPlanilla.toUpperCase().trim() : null;
  const conocida = epsConocida(nombre) ?? (codigo ? epsDeCodigo(codigo) : null);
  const epsCodigos = [...new Set([...(codigo ? [codigo] : []), ...(conocida?.codigos ?? [])])];
  return {
    eps: conocida?.nombre ?? nombre.trim(),
    epsCodigos,
    epsSoi: (codigo ? opcionSoiDeCodigo(codigo) : null) ?? opcionEpsSoi(nombre),
    epsCodigoPlanilla: codigo,
  };
}
