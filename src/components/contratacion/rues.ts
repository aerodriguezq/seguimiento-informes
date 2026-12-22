// Consulta asistida del RUES por NIT, usando los datos abiertos que publica
// Confecámaras en datos.gov.co (dataset c82u-588k, API Socrata, sin llave).
// No se consulta la página del RUES: esa página no tiene API pública y
// bloquea robots. La persona confirma los datos antes de guardarlos.

const DATASET = 'https://www.datos.gov.co/resource/c82u-588k.json';
const METADATOS = 'https://www.datos.gov.co/api/views/c82u-588k.json';

export interface RegistroRues {
  razonSocial: string;
  nit: string;
  digitoVerificacion: string;
  estadoMatricula: string;
  categoria: string;
  organizacionJuridica: string;
  camara: string;
  matricula: string;
  ciiuPrincipal: string;
  ciiuSecundario: string;
  ultimoAnoRenovado: string;
  fechaRenovacion: string;
}

export interface ResultadoRues {
  registros: RegistroRues[];
  // Fecha en que Confecámaras actualizó los datos abiertos (AAAA-MM-DD), o null.
  actualizado: string | null;
}

const txt = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function fechaCompacta(v: string): string {
  return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v;
}

// Deja solo los 9 dígitos del NIT (quita puntos, guion y dígito de verificación).
export function nitSinDv(valor: string): string {
  const limpio = valor.split('-')[0].replace(/\D/g, '');
  return limpio.length === 10 ? limpio.slice(0, 9) : limpio;
}

let actualizadoCache: Promise<string | null> | null = null;
function fechaActualizacion(): Promise<string | null> {
  actualizadoCache ??= fetch(METADATOS)
    .then((r) => (r.ok ? r.json() : null))
    .then((m) => (m && typeof m.rowsUpdatedAt === 'number' ? new Date(m.rowsUpdatedAt * 1000).toISOString().slice(0, 10) : null))
    .catch(() => null);
  return actualizadoCache;
}

export async function buscarEnRues(nitEscrito: string): Promise<ResultadoRues> {
  const nit = nitSinDv(nitEscrito);
  if (!/^\d{9}$/.test(nit)) throw new Error('Escribe el NIT de 9 dígitos (sin dígito de verificación) para buscarlo.');
  const params = new URLSearchParams({ nit, $limit: '20' });
  const [respuesta, actualizado] = await Promise.all([fetch(`${DATASET}?${params}`), fechaActualizacion()]);
  if (!respuesta.ok) throw new Error('El servicio de datos abiertos no respondió. Intenta de nuevo en un momento.');
  const filas: Record<string, unknown>[] = await respuesta.json();
  const registros = filas.map((f) => ({
    razonSocial: txt(f.razon_social),
    nit: txt(f.nit) || nit,
    digitoVerificacion: txt(f.digito_verificacion),
    estadoMatricula: txt(f.estado_matricula),
    categoria: txt(f.categoria_matricula),
    organizacionJuridica: txt(f.organizacion_juridica),
    camara: txt(f.camara_comercio),
    matricula: txt(f.matricula),
    ciiuPrincipal: txt(f.cod_ciiu_act_econ_pri),
    ciiuSecundario: txt(f.cod_ciiu_act_econ_sec),
    ultimoAnoRenovado: txt(f.ultimo_ano_renovado),
    fechaRenovacion: fechaCompacta(txt(f.fecha_renovacion)),
  }));
  // Primero la matrícula principal activa, luego las demás.
  const peso = (r: RegistroRues) => (r.estadoMatricula === 'ACTIVA' ? 0 : 2) + (/PRINCIPAL/i.test(r.categoria) ? 0 : 1);
  registros.sort((a, b) => peso(a) - peso(b));
  return { registros, actualizado };
}

// Actividades de la plantilla de Positiva que corresponden a un CIIU de 4
// dígitos: el código de Positiva es riesgo (1) + CIIU (4) + consecutivo (2).
export function actividadesPorCiiu<T>(ciiu: string, actividades: Map<string, T>): [string, T][] {
  if (!/^\d{4}$/.test(ciiu)) return [];
  return [...actividades.entries()].filter(([codigo]) => codigo.length === 7 && codigo.slice(1, 5) === ciiu);
}
