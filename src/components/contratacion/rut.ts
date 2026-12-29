// Lo que se puede sacar del RUT (DIAN, formulario 001 de persona natural) ya
// leído con OCR, para ofrecer autocompletar la ficha con eso en vez de
// volver a escribirlo. El PDF de la DIAN siempre trae las mismas etiquetas de
// campo ("41. Dirección principal", "42. Correo electrónico"...); el OCR las
// linealiza distinto según el escáner, pero esas etiquetas se mantienen, así
// que la extracción se ancla en ellas. Confirmado contra RUT reales ya
// leídos (ver scripts de prueba, 2026-12-22): a veces la etiqueta y el valor
// quedan en la misma línea, a veces en líneas separadas.
//
// Módulo puro, solo para el navegador: la extracción corre sobre el texto
// que ya trajo el OCR (no hace falta el servidor) y el municipio se valida
// contra los mismos catálogos de la plantilla de la ARL que ya se cargan
// para el selector de "Municipio de residencia".

import { normalizeText } from '../../../server/contratacion-plantilla';
import type { CatalogosArl } from './plantillaArl';

export interface DatosRut {
  direccion: string | null;
  correo: string | null;
  municipioResidencia: string | null; // "Municipio, Departamento", lista para el selector
}

function direccionDeRut(texto: string): string | null {
  const m = texto.match(/41\.\s*Direcci[óo]n\s+principal\s+([\s\S]{1,80}?)\s*42\.\s*Correo\s+electr[óo]nico/i);
  if (!m) return null;
  const direccion = m[1].replace(/\s+/g, ' ').trim();
  return direccion || null;
}

function correoDeRut(texto: string): string | null {
  const encontrados = new Set((texto.match(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/g) ?? []).map((c) => c.toLowerCase()));
  return encontrados.size === 1 ? [...encontrados][0] : null;
}

// La sección "UBICACIÓN" (residencia) repite el mismo formato que "Lugar de
// expedición" (del documento de identidad, más arriba en el mismo RUT): para
// no confundir una con otra, se acota primero el bloque entre "UBICACIÓN" y
// "41. Dirección principal" y el municipio se busca solo ahí.
function municipioResidenciaDeRut(texto: string, catalogos: CatalogosArl): string | null {
  const bloque = texto.match(/UBICACI[ÓO]N([\s\S]{0,250}?)41\.\s*Direcci[óo]n/i)?.[1];
  if (!bloque) return null;
  const normalizado = normalizeText(bloque);
  const candidatos = catalogos.municipios.filter((m) => normalizado.includes(normalizeText(m.municipio)) && normalizado.includes(normalizeText(m.departamento)));
  const distintos = new Set(candidatos.map((m) => `${m.municipio}, ${m.departamento}`));
  return distintos.size === 1 ? [...distintos][0] : null;
}

export function datosDeRut(textoOcr: string, catalogos: CatalogosArl): DatosRut {
  return {
    direccion: direccionDeRut(textoOcr),
    correo: correoDeRut(textoOcr),
    municipioResidencia: municipioResidenciaDeRut(textoOcr, catalogos),
  };
}
