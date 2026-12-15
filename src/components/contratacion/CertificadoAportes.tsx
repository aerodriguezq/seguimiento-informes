import React, { useState } from 'react';
import { AlertTriangle, ExternalLink, FileDown, Loader2 } from 'lucide-react';

interface Portal { key: 'soi' | 'aportesenlinea'; label: string }

const PORTALES: Portal[] = [
  { key: 'soi', label: 'ACH SOI' },
  { key: 'aportesenlinea', label: 'Aportes en Línea' },
];

// Nombre de archivo que vino en el header Content-Disposition (si no, uno
// genérico).
function nombreDe(response: Response, portal: string): string {
  const header = response.headers.get('content-disposition') ?? '';
  const m = header.match(/filename\*=UTF-8''([^;]+)/);
  return m ? decodeURIComponent(m[1]) : `certificado-${portal}.pdf`;
}

interface CertificadoAportesProps {
  contratistaId: string;
  mes: string; // para el aria-label, p.ej. "diciembre 2026"
  periodoMes: number; // 1-12
  periodoAnio: number;
  canUsar: boolean;
}

// Descarga en vivo el certificado de aportes a seguridad social de la
// persona, desde el portal del operador de PILA (sin guardar nada en la
// app). Si el portal no responde o no encuentra el registro, ofrece el
// enlace para hacerlo a mano.
export const CertificadoAportes: React.FC<CertificadoAportesProps> = ({ contratistaId, mes, periodoMes, periodoAnio, canUsar }) => {
  const [cargando, setCargando] = useState<Portal['key'] | null>(null);
  const [error, setError] = useState<{ portal: string; mensaje: string; enlaceManual: string | null } | null>(null);

  const descargar = async (portal: Portal) => {
    setCargando(portal.key);
    setError(null);
    try {
      const query = new URLSearchParams({ kind: 'contratacionCertificado', contratistaId, portal: portal.key, mes: String(periodoMes), anio: String(periodoAnio) });
      const response = await fetch(`/api/catalogs?${query}`);
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setError({ portal: portal.label, mensaje: payload?.errors?.[0] || 'No fue posible descargar el certificado.', enlaceManual: payload?.meta?.enlaceManual ?? null });
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nombreDe(response, portal.key);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError({ portal: portal.label, mensaje: 'No fue posible descargar el certificado.', enlaceManual: null });
    } finally {
      setCargando(null);
    }
  };

  if (!canUsar) return null;

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Certificado de aportes de ${mes}`}>
      <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1a7fe0]"><FileDown className="h-4 w-4" /> Certificado de aportes</h5>
      <p className="mt-1 text-[11px] text-slate-500">Se consulta en vivo con la cédula y la EPS de la persona (pestaña Datos del contratista), para el mes de esta cuenta.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {PORTALES.map((portal) => (
          <button
            key={portal.key}
            type="button"
            onClick={() => void descargar(portal)}
            disabled={cargando !== null}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            {cargando === portal.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            Descargar de {portal.label}
          </button>
        ))}
      </div>
      {error && (
        <p className="mt-2 flex flex-wrap items-start gap-1.5 text-xs text-rose-700" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {error.portal}: {error.mensaje}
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
