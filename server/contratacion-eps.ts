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
}

export const EPS: Eps[] = [
  { nombre: 'Salud Total', codigos: ['EPS002'], claves: [/salud total/] },
  { nombre: 'Sura', codigos: ['EPS010'], claves: [/suramericana/, /\beps sura\b/, /^sura$/] },
  { nombre: 'Nueva EPS', codigos: ['EPS037', 'EPS041'], claves: [/nueva eps/] },
  { nombre: 'Sanitas', codigos: ['EPS005'], claves: [/sanitas/] },
  { nombre: 'Compensar', codigos: ['EPS008'], claves: [/compensar/] },
  { nombre: 'Famisanar', codigos: ['EPS017'], claves: [/famisanar/] },
  { nombre: 'Coosalud', codigos: ['EPS042', 'ESSC24'], claves: [/coosalud/] },
  { nombre: 'Mutual Ser', codigos: ['EPS048', 'ESSC07'], claves: [/mutual ser/, /mut ser/] },
  { nombre: 'Aliansalud', codigos: ['EPS001'], claves: [/aliansalud/] },
  { nombre: 'SOS', codigos: ['EPS018'], claves: [/\bs ?o ?s eps\b/, /servicio occidental de salud/, /^sos$/] },
  { nombre: 'Comfenalco Valle', codigos: ['EPS012'], claves: [/comfenalco valle/] },
  { nombre: 'Savia Salud', codigos: ['EPS040'], claves: [/savia salud/] },
  { nombre: 'Salud Mía', codigos: ['EPS046', 'EPSC49'], claves: [/salud mia/] },
  { nombre: 'Salud Bolívar', codigos: ['EPS047'], claves: [/salud bolivar/] },
  { nombre: 'Capital Salud', codigos: ['EPSC34'], claves: [/capital salud/] },
  { nombre: 'Emssanar', codigos: ['ESSC18'], claves: [/emssanar/] },
  { nombre: 'Asmet Salud', codigos: ['ESSC62'], claves: [/asmet salud/] },
  { nombre: 'Cajacopi', codigos: ['CCF055'], claves: [/cajacopi/] },
  { nombre: 'Familiar de Colombia', codigos: ['CCFC33'], claves: [/familiar de colombia/] },
  { nombre: 'Capresoca', codigos: ['EPSC25'], claves: [/capresoca/] },
  { nombre: 'Comfachocó', codigos: ['CCFC20'], claves: [/comfachoco/] },
  { nombre: 'Comfaoriente', codigos: ['CCFC50'], claves: [/comfaoriente/] },
  { nombre: 'Dusakawi', codigos: ['EPSIC1'], claves: [/dusakawi/] },
  { nombre: 'Anas Wayuu', codigos: ['EPSIC4'], claves: [/anas wayuu/] },
  { nombre: 'Mallamas', codigos: ['EPSIC5'], claves: [/mallamas/] },
  { nombre: 'Pijaos Salud', codigos: ['EPSIC6'], claves: [/pijao ?salud/] },
];

const limpio = (texto: string) => normalizeText(texto).replace(/[.]/g, '').replace(/\s+/g, ' ');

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
  const codigos = new Set(texto.toUpperCase().match(/\b(?:EPS|ESS|CCF)[A-Z]{0,2}\d{1,3}\b/g) ?? []);
  return EPS.filter((eps) => eps.codigos.some((c) => codigos.has(c)) || eps.claves.filter((re) => !re.source.startsWith('^')).some((re) => re.test(texto)));
}

// La EPS de la planilla si es una sola (si aparecen dos, no se adivina).
export function epsDePlanilla(textoOcr: string): string | null {
  const encontradas = epsEnTexto(textoOcr);
  return encontradas.length === 1 ? encontradas[0].nombre : null;
}

// Lo que el userscript de ACH SOI necesita para elegir la opción: los códigos
// (el formulario los muestra al inicio de cada opción) y el nombre.
export function datosEpsParaPortal(nombre: string): { eps: string; epsCodigos: string[] } {
  const conocida = epsConocida(nombre);
  return { eps: conocida?.nombre ?? nombre.trim(), epsCodigos: conocida?.codigos ?? [] };
}
