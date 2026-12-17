import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, FileDown, Loader2 } from 'lucide-react';
import { contratacionRequest } from './contratacionShared';

// Solo ACH SOI se puede consultar en automático (probado con datos reales).
// Los otros dos exigen algo que un servidor no puede resolver solo, así que
// quedan como enlace directo para hacerlo a mano:
// - Aportes en Línea: su formulario de "Generar certificado" tiene reCAPTCHA
//   (confirmado el 2026-12-16 viendo el sitio real -- antes no se veía en el
//   HTML crudo que se había revisado). Para no hacerle teclear todo, el
//   enlace lleva los datos en el fragmento (#...) de la URL -- nunca llegan
//   al servidor de Aportes en Línea -- y, con el userscript de
//   tools/userscripts/aportes-en-linea-autofill.user.js instalado (una sola
//   vez, en Tampermonkey), los deja ya puestos en el formulario: solo falta
//   el reCAPTCHA y el botón "Generar certificado".
// - Asopagos: su certificado de pago (descargarCertificacionPago.jsp) no
//   pide login -- eso solo hace falta para "Paga tu planilla" y otras
//   funciones (ver asopagos-login-autofill.user.js) -- pero sí pide
//   resolver un captcha de imagen propio (confirmado el 2026-12-16 viendo
//   el formulario real). Ese formulario solo carga bien si se llega por la
//   portada (entrar directo a la URL del .jsp hace que el sitio redirija de
//   vuelta a la portada), y Tampermonkey no corre ningún script en esa
//   portada (confirmado en vivo: su propio ícono dice "no hay ningún script
//   en ejecución" ahí, aunque sí corre dentro del formulario) -- por eso los
//   datos no pueden pasar por el fragmento de la URL ni por GM_setValue/
//   GM_getValue. En vez de eso usan window.name: se abre la pestaña con
//   `abrirAsopagos` (más abajo) y se le pone el dato en `window.name` ANTES
//   de navegarla -- eso sobrevive a cualquier redirección dentro de la misma
//   pestaña, sin depender de que corra ningún script ahí. El formulario
//   (ver asopagos-certificado-autofill.user.js) lo lee con `window.top.name`
//   -- válido porque está en el mismo origen que la portada.
const MANUALES: { key: string; label: string; url: string; motivo: string }[] = [
  { key: 'aportesenlinea', label: 'Aportes en Línea', url: 'https://empresas.aportesenlinea.com/Autoservicio/CertificadoAportes.aspx', motivo: 'su formulario pide resolver un reCAPTCHA' },
  { key: 'asopagos', label: 'Asopagos', url: 'https://www.enlace-apb.com/interssi/', motivo: 'su formulario pide resolver un captcha de imagen' },
];

// ACH SOI: desde el 2026-12-16 su sitio pide verificar el navegador
// (Radware) y la consulta automática ya no pasa. Se abre en el navegador de
// la persona -- ahí la verificación pasa sola -- con los datos en
// window.name, que sobrevive a la recarga que hace esa verificación dentro
// de la misma pestaña. Con soi-certificado-autofill.user.js instalado
// (Tampermonkey), el formulario de "Certificado de aportes" queda lleno:
// solo falta el botón para descargar el PDF.
const SOI_URL = 'https://servicio.nuevosoi.com.co/soi/consultarplanillas.do';

function abrirSOI(datos: { cedula: string; eps: string; mes: number; anio: number }) {
  const payload = JSON.stringify({ app: 'seguimiento-informes', portal: 'soi', cedula: datos.cedula, eps: datos.eps, mes: String(datos.mes), anio: String(datos.anio) });
  const ventana = window.open('', '_blank');
  if (!ventana) {
    window.open(SOI_URL, '_blank', 'noreferrer');
    return;
  }
  ventana.name = payload;
  ventana.location.href = SOI_URL;
}

function abrirAsopagos(datos: { cedula: string; mes: number; anio: number }) {
  const payload = JSON.stringify({ cedula: datos.cedula, mes: String(datos.mes).padStart(2, '0'), anio: String(datos.anio) });
  const ventana = window.open('', '_blank');
  if (!ventana) {
    window.open('https://www.enlace-apb.com/interssi/', '_blank', 'noreferrer');
    return;
  }
  ventana.name = payload;
  ventana.location.href = 'https://www.enlace-apb.com/interssi/';
}

// IDs reales del formulario (ctl00$contenido$... en el HTML de la página),
// confirmados viendo el sitio el 2026-12-16 -- ver el userscript para cómo
// se usan.
function urlAportesEnLinea(base: string, datos: { cedula: string; eps: string; fechaExpedicionCedula: string | null; mes: number; anio: number }): string {
  if (!datos.cedula || !datos.eps || !datos.fechaExpedicionCedula) return base;
  const params = new URLSearchParams({
    cedula: datos.cedula,
    eps: datos.eps,
    fechaExp: datos.fechaExpedicionCedula.replace(/-/g, '/'), // DB: YYYY-MM-DD -> el campo pide AAAA/MM/DD
    mes: String(datos.mes).padStart(2, '0'),
    anio: String(datos.anio),
  });
  return `${base}#${params.toString()}`;
}

interface DocumentoPlanilla { tipo: string | null; operadorPlanilla: string | null }
interface EstadoDocumentos { documentos: DocumentoPlanilla[] }

interface CertificadoAportesProps {
  contratistaId: string;
  cuentaId: string; // para leer con qué operador se identificó la planilla ya subida (Documentos), y para saber a qué carpeta de Drive subir el certificado
  cedula: string;
  eps: string;
  fechaExpedicionCedula: string | null;
  mes: string; // para el aria-label, p.ej. "diciembre 2026"
  periodoMes: number; // 1-12
  periodoAnio: number;
  canUsar: boolean;
}

// Consulta en vivo el certificado de aportes a seguridad social de la
// persona desde ACH SOI y lo sube a la carpeta de Drive ya vinculada a esta
// cuenta de cobro (no se descarga al navegador) -- el único de los tres
// operadores de PILA que se puede automatizar. Si la planilla que ya se
// subió en Documentos quedó identificada con otro operador, se ofrece su
// enlace directo en vez del botón.
export const CertificadoAportes: React.FC<CertificadoAportesProps> = ({ contratistaId, cuentaId, cedula, eps, fechaExpedicionCedula, mes, periodoMes, periodoAnio, canUsar }) => {
  const [operador, setOperador] = useState<string | null | undefined>(undefined); // undefined = aún sin cargar
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<{ mensaje: string; enlaceManual: string | null } | null>(null);
  const [subido, setSubido] = useState<{ nombreArchivo: string; enlace: string | null } | null>(null);

  useEffect(() => {
    let vivo = true;
    contratacionRequest<EstadoDocumentos>('GET', { kind: 'contratacionDocumentos', cuentaId })
      .then((data) => {
        if (!vivo) return;
        const planillas = data.documentos.filter((d) => d.tipo === 'Planilla de seguridad social' && d.operadorPlanilla);
        const operadores = [...new Set(planillas.map((d) => d.operadorPlanilla))];
        setOperador(operadores.length === 1 ? operadores[0] : null);
      })
      .catch(() => { if (vivo) setOperador(null); });
    return () => { vivo = false; };
  }, [cuentaId]);

  const subirSOI = async () => {
    setCargando(true);
    setError(null);
    setSubido(null);
    try {
      const response = await fetch('/api/catalogs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'contratacionCertificado', data: { contratistaId, cuentaId, portal: 'soi', mes: periodoMes, anio: periodoAnio } }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError({ mensaje: payload?.errors?.[0] || 'No fue posible subir el certificado.', enlaceManual: payload?.meta?.enlaceManual ?? null });
        return;
      }
      setSubido({ nombreArchivo: payload.data.nombreArchivo, enlace: payload.data.enlace ?? null });
    } catch {
      setError({ mensaje: 'No fue posible subir el certificado.', enlaceManual: null });
    } finally {
      setCargando(false);
    }
  };

  if (!canUsar) return null;

  const manualDetectado = MANUALES.find((m) => m.key === operador);
  // Si el OCR identificó con cuál de los tres operadores quedó la planilla
  // (SOI, Aportes en Línea o Asopagos), se muestra solo el botón/enlace de
  // ese -- nunca los otros dos, que no le sirven a esta persona. Sin un
  // operador identificado, se ofrecen los tres.
  const mostrarBotonSOI = !manualDetectado;
  const manualesAMostrar = manualDetectado ? [manualDetectado] : operador === 'soi' ? [] : MANUALES;

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Certificado de aportes de ${mes}`}>
      <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1a7fe0]"><FileDown className="h-4 w-4" /> Certificado de aportes</h5>
      <p className="mt-1 text-[11px] text-slate-500">
        {mostrarBotonSOI
          ? 'ACH SOI pide verificar el navegador y ya no deja consultar en automático: «Abrir ACH SOI» lo abre con la cédula, la EPS y el mes de esta cuenta ya puestos (con el userscript instalado). Descarga el PDF y súbelo a la carpeta de Drive de esta cuenta.'
          : 'Con la cédula y la EPS de la persona (pestaña Datos del contratista), para el mes de esta cuenta.'}
        {manualDetectado && ` Identificado por la planilla subida en Documentos: ${manualDetectado.label}.`}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {mostrarBotonSOI && (
          <button
            type="button"
            onClick={() => abrirSOI({ cedula, eps, mes: periodoMes, anio: periodoAnio })}
            title="Abre ACH SOI en otra pestaña. Con el userscript instalado (ver tools/userscripts), llega con la cédula, la EPS y el período ya puestos: solo falta descargar el PDF."
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px]! font-bold! text-white hover:bg-blue-700"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Abrir ACH SOI (a mano)
          </button>
        )}
        {mostrarBotonSOI && (
          <button
            type="button"
            onClick={() => void subirSOI()}
            disabled={cargando}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            {cargando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            Intentar subirlo a Drive en automático
          </button>
        )}
        {manualesAMostrar.map((m) => {
          const tieneAutofill = m.key === 'aportesenlinea' || m.key === 'asopagos';
          const title = `No se puede automatizar: ${m.motivo}.${tieneAutofill ? ' Con el userscript instalado (ver tools/userscripts), llega con los datos ya puestos.' : ''}`;
          const className = 'inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50';
          if (m.key === 'asopagos') {
            return (
              <button key={m.key} type="button" onClick={() => abrirAsopagos({ cedula, mes: periodoMes, anio: periodoAnio })} title={title} className={className}>
                <ExternalLink className="h-3.5 w-3.5" /> Abrir {m.label} (a mano)
              </button>
            );
          }
          const href = m.key === 'aportesenlinea' ? urlAportesEnLinea(m.url, { cedula, eps, fechaExpedicionCedula, mes: periodoMes, anio: periodoAnio }) : m.url;
          return (
            <a key={m.key} href={href} target="_blank" rel="noreferrer" title={title} className={className}>
              <ExternalLink className="h-3.5 w-3.5" /> Abrir {m.label} (a mano)
            </a>
          );
        })}
      </div>

      {subido && (
        <p className="mt-2 flex flex-wrap items-start gap-1.5 text-xs text-emerald-700">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Subido a Drive: «{subido.nombreArchivo}».
            {subido.enlace && (
              <a href={subido.enlace} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline">
                Verlo <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </span>
        </p>
      )}

      {error && (
        <p className="mt-2 flex flex-wrap items-start gap-1.5 text-xs text-rose-700" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            ACH SOI: {error.mensaje}
            {error.enlaceManual === SOI_URL && (
              <button type="button" onClick={() => abrirSOI({ cedula, eps, mes: periodoMes, anio: periodoAnio })} className="ml-1 inline-flex items-center gap-1 text-xs! font-semibold! text-blue-700 hover:underline">
                Abrir ACH SOI con los datos <ExternalLink className="h-3 w-3" />
              </button>
            )}
            {error.enlaceManual && error.enlaceManual !== SOI_URL && (
              <a href={error.enlaceManual} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline">
                Hacerlo a mano <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </span>
        </p>
      )}
    </section>
  );
};
