import React, { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, FileDown, Loader2 } from 'lucide-react';
import { contratacionRequest } from './contratacionShared';

// Solo ACH SOI se puede descargar en automático (probado con datos reales).
// Los otros dos exigen algo que un servidor no puede resolver solo, así que
// quedan como enlace directo para hacerlo a mano:
// - Aportes en Línea: su formulario de "Generar certificado" tiene reCAPTCHA
//   (confirmado el 2026-12-16 viendo el sitio real -- antes no se veía en el
//   HTML crudo que se había revisado).
// - Asopagos: su portal exige usuario y clave (ver contratacion-certificados.ts).
const MANUALES: { key: string; label: string; url: string; motivo: string }[] = [
  { key: 'aportesenlinea', label: 'Aportes en Línea', url: 'https://empresas.aportesenlinea.com/Autoservicio/CertificadoAportes.aspx', motivo: 'su formulario pide resolver un reCAPTCHA' },
  { key: 'asopagos', label: 'Asopagos', url: 'https://www.enlace-apb.com/interssi/', motivo: 'su portal exige usuario y clave' },
];

// Nombre de archivo que vino en el header Content-Disposition (si no, uno
// genérico).
function nombreDe(response: Response): string {
  const header = response.headers.get('content-disposition') ?? '';
  const m = header.match(/filename\*=UTF-8''([^;]+)/);
  return m ? decodeURIComponent(m[1]) : 'certificado-soi.pdf';
}

interface DocumentoPlanilla { tipo: string | null; operadorPlanilla: string | null }
interface EstadoDocumentos { documentos: DocumentoPlanilla[] }

interface CertificadoAportesProps {
  contratistaId: string;
  cuentaId: string; // para leer con qué operador se identificó la planilla ya subida (Documentos)
  mes: string; // para el aria-label, p.ej. "diciembre 2026"
  periodoMes: number; // 1-12
  periodoAnio: number;
  canUsar: boolean;
}

// Descarga en vivo el certificado de aportes a seguridad social de la
// persona desde ACH SOI (sin guardar nada en la app) -- el único de los tres
// operadores de PILA que se puede automatizar. Si la planilla que ya se
// subió en Documentos quedó identificada con otro operador, se ofrece su
// enlace directo en vez del botón.
export const CertificadoAportes: React.FC<CertificadoAportesProps> = ({ contratistaId, cuentaId, mes, periodoMes, periodoAnio, canUsar }) => {
  const [operador, setOperador] = useState<string | null | undefined>(undefined); // undefined = aún sin cargar
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<{ mensaje: string; enlaceManual: string | null } | null>(null);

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

  const descargarSOI = async () => {
    setCargando(true);
    setError(null);
    try {
      const query = new URLSearchParams({ kind: 'contratacionCertificado', contratistaId, portal: 'soi', mes: String(periodoMes), anio: String(periodoAnio) });
      const response = await fetch(`/api/catalogs?${query}`);
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setError({ mensaje: payload?.errors?.[0] || 'No fue posible descargar el certificado.', enlaceManual: payload?.meta?.enlaceManual ?? null });
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nombreDe(response);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError({ mensaje: 'No fue posible descargar el certificado.', enlaceManual: null });
    } finally {
      setCargando(false);
    }
  };

  if (!canUsar) return null;

  const manualDetectado = MANUALES.find((m) => m.key === operador);
  // Sin un operador identificado (o si es SOI), se ofrece el botón
  // automático; junto con él, igual se dejan los enlaces manuales de los
  // otros dos por si no era SOI.
  const mostrarBotonSOI = !manualDetectado;
  const manualesAMostrar = manualDetectado ? [manualDetectado] : MANUALES;

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Certificado de aportes de ${mes}`}>
      <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1a7fe0]"><FileDown className="h-4 w-4" /> Certificado de aportes</h5>
      <p className="mt-1 text-[11px] text-slate-500">
        Se consulta en vivo con la cédula y la EPS de la persona (pestaña Datos del contratista), para el mes de esta cuenta.
        {manualDetectado && ` Identificado por la planilla subida en Documentos: ${manualDetectado.label}.`}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {mostrarBotonSOI && (
          <button
            type="button"
            onClick={() => void descargarSOI()}
            disabled={cargando}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            {cargando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            Descargar de ACH SOI
          </button>
        )}
        {manualesAMostrar.map((m) => (
          <a
            key={m.key}
            href={m.url}
            target="_blank"
            rel="noreferrer"
            title={`No se puede automatizar: ${m.motivo}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Abrir {m.label} (a mano)
          </a>
        ))}
      </div>

      {error && (
        <p className="mt-2 flex flex-wrap items-start gap-1.5 text-xs text-rose-700" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            ACH SOI: {error.mensaje}
            {error.enlaceManual && (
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
