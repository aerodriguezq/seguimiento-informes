import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, Check, ExternalLink, FileText, FolderOpen, Image as ImageIcon, Link2, Loader2, Pencil, RefreshCw, ScanText, Unlink, X,
} from 'lucide-react';
import { DOCUMENTOS_REQUERIDOS, SIN_IDENTIFICAR, TIPOS_DOCUMENTO } from '../../../server/contratacion-documentos-tipos';
import { ContratacionError, contratacionRequest } from './contratacionShared';
import { ListaDesplegable, Opcion } from '../common/ListaDesplegable';
import { INPUT } from './contratacionFields';
import { EVENTO_CERTIFICADO, EVENTO_DOCUMENTOS, type CertificadoSubido, type ResumenPlanilla } from './CertificadoAportes';
import { IbcPlanilla } from './IbcPlanilla';
import type { RevisionIbc } from '../../../server/contratacion-ibc';

export interface DocumentoCuenta {
  fileId: string;
  nombre: string;
  mimeType: string;
  tamano: number | null;
  enlace: string;
  tipo: string | null; // null = aún sin leer
  tipoOcr: string | null;
  manual: boolean;
  leido: boolean;
  cedulaEncontrada: boolean | null;
  error: string;
  extracto: string;
  operadorPlanilla: string | null; // solo en la planilla y el certificado de aportes
  alertas: string[]; // lo que hay que revisar de la planilla frente a la cuenta (período, EPS, sin pagar, IBC)
  ibc?: RevisionIbc | null; // IBC pagado frente al contrato (solo en la planilla y el certificado de aportes)
  sePuedeVer: boolean;
  general: boolean; // vive en la carpeta del contratista, no en la subcarpeta de esta cuenta: aplica a todas sus cuentas
}

interface EstadoDocumentos {
  vinculo: { url: string; nombre: string; esCarpeta: boolean; revisadaEn: string | null } | null;
  documentos: DocumentoCuenta[];
  planilla: ResumenPlanilla | null;
  ibc?: RevisionIbc | null; // la revisión del IBC de la planilla pagada
  pendientes: number;
  otrasVinculadas?: number[]; // otras cuentas del contratista que quedaron vinculadas al detectar subcarpetas "Cuenta #N"
}

// Cuando se pega la carpeta del contratista (con subcarpetas "Cuenta #1",
// "Cuenta #2"...), el servidor vincula de una vez todas las cuentas que
// coincidan; las demás instancias de este componente (una por cuenta) se
// enteran por este evento y recargan la suya si les tocó.
const EVENTO_DRIVE_VINCULADO = 'contratacion:drive-vinculado';

const BOTON = 'inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px]! font-semibold! text-slate-600 hover:bg-slate-50 disabled:opacity-50';

const esImagen = (mimeType: string) => mimeType.startsWith('image/');

const TipoChip: React.FC<{ doc: DocumentoCuenta }> = ({ doc }) => {
  if (!doc.leido && !doc.manual) return <span className="inline-flex items-center gap-1 text-[11px] text-slate-500"><Loader2 className="h-3 w-3 animate-spin" /> Por leer</span>;
  const sinTipo = doc.tipo === SIN_IDENTIFICAR;
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${sinTipo ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-blue-200 bg-blue-50 text-blue-800'}`} title={doc.manual ? `Corregido a mano (el OCR dijo: ${doc.tipoOcr ?? 'aún sin leer'})` : 'Identificado por OCR'}>
      {doc.tipo}{doc.manual ? ' ✎' : ''}
    </span>
  );
};

// Vive en la carpeta del contratista (no en la subcarpeta de esta cuenta):
// aplica a todas sus cuentas de cobro, no solo a esta.
const GeneralAviso: React.FC<{ doc: DocumentoCuenta }> = ({ doc }) => {
  if (!doc.general) return null;
  return (
    <span className="inline-flex items-center gap-0.5 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800" title="Vive en la carpeta del contratista: aplica a todas sus cuentas de cobro, no solo a esta">
      General
    </span>
  );
};

// La cédula solo se espera en los documentos que hablan de la persona.
const CedulaAviso: React.FC<{ doc: DocumentoCuenta }> = ({ doc }) => {
  if (doc.cedulaEncontrada === null || !doc.leido) return null;
  return doc.cedulaEncontrada
    ? <span className="inline-flex items-center gap-0.5 text-[11px] text-emerald-700"><Check className="h-3 w-3" /> Cédula</span>
    : <span className="inline-flex items-center gap-0.5 text-[11px] text-slate-500" title="El número de cédula de la persona no aparece en el texto reconocido">Sin la cédula</span>;
};

const FilaDocumento: React.FC<{ doc: DocumentoCuenta; onAbrir: () => void }> = ({ doc, onAbrir }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5">
    <button type="button" onClick={onAbrir} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs! text-slate-700 hover:text-blue-700" title="Ver documento">
      {esImagen(doc.mimeType) ? <ImageIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" /> : <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
      <span className="truncate">{doc.nombre}</span>
    </button>
    <CedulaAviso doc={doc} />
    <TipoChip doc={doc} />
    {doc.error && <span className="basis-full text-[11px] text-amber-700">{doc.error}</span>}
    {doc.alertas?.map((alerta) => (
      <span key={alerta} className="flex basis-full items-start gap-1 text-[11px] font-medium text-amber-800"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {alerta}</span>
    ))}
  </li>
);

export interface VinculoDrive { url: string; nombre: string }

interface DocumentosCuentaProps {
  cuentaId: string;
  mes: string;
  canEdit: boolean;
  onVinculoChange?: (vinculo: VinculoDrive | null) => void; // para mostrar un acceso directo arriba en la tarjeta de la cuenta
}

// Documentos de Google Drive de una cuenta de cobro: se vincula una carpeta
// (o un archivo), Google los lee con OCR y la app identifica cada uno.
export const DocumentosCuenta: React.FC<DocumentosCuentaProps> = ({ cuentaId, mes, canEdit, onVinculoChange }) => {
  const [estado, setEstado] = useState<EstadoDocumentos | null>(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState<'' | 'vinculando' | 'leyendo' | 'desvinculando'>('');
  const [editandoUrl, setEditandoUrl] = useState(false);
  const [url, setUrl] = useState('');
  const [visor, setVisor] = useState<string | null>(null); // fileId abierto
  const [aviso, setAviso] = useState('');
  const vivo = useRef(true);
  useEffect(() => () => { vivo.current = false; }, []);

  const cargar = useCallback(async () => {
    try {
      const data = await contratacionRequest<EstadoDocumentos>('GET', { kind: 'contratacionDocumentos', cuentaId });
      if (vivo.current) { setEstado(data); setError(''); }
    } catch (e) {
      if (vivo.current) setError(e instanceof Error ? e.message : 'No fue posible cargar los documentos.');
    }
  }, [cuentaId]);

  useEffect(() => { void cargar(); }, [cargar]);

  // "Certificado de aportes" usa lo que dice la planilla (operador, período,
  // EPS): se le avisa cada vez que cambia lo leído.
  useEffect(() => {
    if (estado) window.dispatchEvent(new CustomEvent(EVENTO_DOCUMENTOS, { detail: { cuentaId, planilla: estado.planilla ?? null } }));
  }, [estado, cuentaId]);

  // Para el acceso directo a la carpeta arriba en la tarjeta de la cuenta.
  useEffect(() => {
    if (estado) onVinculoChange?.(estado.vinculo ? { url: estado.vinculo.url, nombre: estado.vinculo.nombre } : null);
  }, [estado, onVinculoChange]);


  // Cada llamada lee hasta donde le alcanza el tiempo; se sigue mientras
  // avance.
  const leer = async (data: Record<string, unknown>, fase: 'vinculando' | 'leyendo') => {
    setOcupado(fase);
    setError('');
    setAviso('');
    try {
      let actual = await contratacionRequest<EstadoDocumentos>('POST', {}, { kind: 'contratacionDocumentos', data: { cuentaId: Number(cuentaId), ...data } });
      if (!vivo.current) return;
      setEstado(actual);
      setEditandoUrl(false);
      setOcupado('leyendo');
      if (actual.otrasVinculadas?.length) {
        setAviso(`Se detectaron subcarpetas por cuenta en esa carpeta: también se vinculó la de ${actual.otrasVinculadas.length === 1 ? 'otra cuenta' : `otras ${actual.otrasVinculadas.length} cuentas`} de este contratista.`);
        window.dispatchEvent(new CustomEvent(EVENTO_DRIVE_VINCULADO, { detail: { cuentaIds: actual.otrasVinculadas } }));
      }
      while (actual.pendientes > 0 && vivo.current) {
        const siguiente = await contratacionRequest<EstadoDocumentos>('POST', {}, { kind: 'contratacionDocumentos', data: { cuentaId: Number(cuentaId), continuar: true } });
        if (!vivo.current) return;
        setEstado(siguiente);
        if (siguiente.pendientes >= actual.pendientes) break;
        actual = siguiente;
      }
    } catch (e) {
      if (vivo.current) setError(e instanceof ContratacionError || e instanceof Error ? e.message : 'No fue posible leer los documentos.');
    } finally {
      if (vivo.current) setOcupado('');
    }
  };

  // Cuando el certificado de ACH SOI llega a Drive, se lee de una vez.
  const leerRef = useRef(leer);
  leerRef.current = leer;
  useEffect(() => {
    const alSubir = (e: Event) => {
      const detalle = (e as CustomEvent<CertificadoSubido>).detail;
      if (detalle.ok && detalle.cuentaId === cuentaId) void leerRef.current({}, 'leyendo');
    };
    window.addEventListener(EVENTO_CERTIFICADO, alSubir);
    return () => window.removeEventListener(EVENTO_CERTIFICADO, alSubir);
  }, [cuentaId]);

  // Cuando OTRA cuenta del mismo contratista vincula la carpeta y detecta
  // subcarpetas "Cuenta #N", esta instancia ya quedó apuntando a la suya (el
  // servidor ya listó su contenido) pero todavía sin leer con OCR -- "continuar"
  // retoma esa lectura sin volver a listar la carpeta.
  useEffect(() => {
    const alVincular = (e: Event) => {
      const detalle = (e as CustomEvent<{ cuentaIds: number[] }>).detail;
      if (detalle.cuentaIds.includes(Number(cuentaId))) void leerRef.current({ continuar: true }, 'leyendo');
    };
    window.addEventListener(EVENTO_DRIVE_VINCULADO, alVincular);
    return () => window.removeEventListener(EVENTO_DRIVE_VINCULADO, alVincular);
  }, [cuentaId, cargar]);

  const desvincular = async () => {
    if (!window.confirm(`¿Quitar el enlace de Drive de la cuenta de ${mes}? Los archivos siguen en Drive; solo se borra lo leído aquí.`)) return;
    setOcupado('desvinculando');
    try {
      setEstado(await contratacionRequest<EstadoDocumentos>('POST', {}, { kind: 'contratacionDocumentos', data: { cuentaId: Number(cuentaId), url: '' } }));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No fue posible quitar el enlace.');
    } finally {
      setOcupado('');
    }
  };

  const corregir = async (fileId: string, cambio: { tipo?: string; releer?: boolean }) => {
    try {
      const data = await contratacionRequest<EstadoDocumentos>('PATCH', {}, { kind: 'contratacionDocumentos', data: { cuentaId: Number(cuentaId), fileId, ...cambio } });
      setEstado(data);
      if (cambio.releer) await leer({ continuar: true }, 'leyendo');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No fue posible guardar el cambio.');
    }
  };

  const vinculo = estado?.vinculo ?? null;
  const documentos = estado?.documentos ?? [];
  const leidos = documentos.filter((doc) => doc.leido).length;
  const generales = documentos.filter((doc) => doc.general);
  const propios = documentos.filter((doc) => !doc.general);
  const mostrarFormulario = canEdit && (!vinculo || editandoUrl);

  const formulario = mostrarFormulario && (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => { e.preventDefault(); if (url.trim()) void leer({ url: url.trim() }, 'vinculando'); }}
    >
      <input
        type="url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://drive.google.com/drive/folders/…"
        aria-label={`Enlace de Google Drive de la cuenta de ${mes}`}
        disabled={Boolean(ocupado)}
        className={`${INPUT} min-w-60 flex-1 text-xs!`}
      />
      <button type="submit" disabled={Boolean(ocupado) || !url.trim()} className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-[11px]! font-bold! text-white hover:bg-blue-700 disabled:opacity-50">
        <Link2 className="h-3.5 w-3.5" /> Vincular y leer
      </button>
      {vinculo && <button type="button" onClick={() => setEditandoUrl(false)} className={BOTON}>Cancelar</button>}
    </form>
  );

  return (
    <section className="mt-4 border-t border-blue-100 pt-3" aria-label={`Documentos de la cuenta de ${mes}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1a7fe0]"><ScanText className="h-4 w-4" /> Documentos en Drive</h5>
        {vinculo && canEdit && !editandoUrl && (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => void leer({}, 'leyendo')} disabled={Boolean(ocupado)} className={BOTON}><RefreshCw className={`h-3 w-3 ${ocupado === 'leyendo' ? 'animate-spin' : ''}`} /> Volver a revisar</button>
            <button type="button" onClick={() => { setUrl(vinculo.url); setEditandoUrl(true); }} disabled={Boolean(ocupado)} className={BOTON}><Pencil className="h-3 w-3" /> Cambiar enlace</button>
            <button type="button" onClick={() => void desvincular()} disabled={Boolean(ocupado)} className={`${BOTON} hover:text-rose-700`}><Unlink className="h-3 w-3" /> Desvincular</button>
          </div>
        )}
      </div>

      {estado === null && !error && <p className="mt-2 text-xs text-slate-500">Cargando documentos…</p>}

      {vinculo && !editandoUrl && (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
          <FolderOpen className="h-3.5 w-3.5 text-slate-400" />
          <a href={vinculo.url} target="_blank" rel="noreferrer" className="font-medium text-blue-700 hover:underline">{vinculo.nombre || 'Abrir en Drive'}</a>
          {vinculo.revisadaEn && <span className="text-slate-400">· revisada {vinculo.revisadaEn.slice(8, 10)}/{vinculo.revisadaEn.slice(5, 7)}/{vinculo.revisadaEn.slice(0, 4)} {vinculo.revisadaEn.slice(11)}</span>}
        </p>
      )}

      {estado !== null && !vinculo && !canEdit && <p className="mt-2 text-xs text-slate-500">Sin documentos vinculados.</p>}
      {mostrarFormulario && (
        <div className="mt-2 space-y-1">
          {formulario}
          <p className="text-[11px] text-slate-500">Pega el enlace de la carpeta (o del archivo) con los documentos de esta cuenta, o el de la carpeta del contratista si tiene una subcarpeta por cuenta («Cuenta #1», «Cuenta #2»…): se vincula cada una con la cuenta que le corresponda. Debe estar compartida con la cuenta de Google conectada en la app.</p>
        </div>
      )}

      {ocupado && ocupado !== 'desvinculando' && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-blue-700" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {ocupado === 'vinculando' ? 'Abriendo el enlace…' : `Leyendo documentos con OCR… ${documentos.length ? `${leidos} de ${documentos.length}` : ''}`}
        </p>
      )}
      {error && <p className="mt-2 flex items-start gap-1.5 text-xs text-rose-700" role="alert"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}</p>}
      {aviso && <p className="mt-2 flex items-start gap-1.5 text-xs text-emerald-700" role="status"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {aviso}</p>}

      {vinculo && !editandoUrl && (
        <>
          <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Documentos requeridos">
            {DOCUMENTOS_REQUERIDOS.map((tipo) => {
              const delTipo = documentos.filter((doc) => doc.tipo === tipo);
              const esta = delTipo.length > 0;
              // Está, pero ninguno sirve tal cual (p. ej. la planilla sin pagar o de otro mes).
              const revisar = esta && delTipo.every((doc) => doc.alertas?.length);
              const enEspera = !esta && estado !== null && estado.pendientes > 0;
              return (
                <li key={tipo} title={revisar ? delTipo.flatMap((doc) => doc.alertas).join(' ') : undefined} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${esta && !revisar ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : enEspera ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
                  {esta && !revisar ? <Check className="h-3 w-3" /> : enEspera ? <Loader2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                  {tipo}{revisar ? ': revisar' : !esta && !enEspera ? ': falta' : ''}
                </li>
              );
            })}
          </ul>

          {documentos.length === 0 && estado !== null && !ocupado && <p className="mt-2 text-xs text-slate-500">La carpeta no tiene archivos.</p>}
          {generales.length > 0 && (
            <div className="mt-2.5">
              <h6 className="flex items-center gap-1 text-[11px] font-semibold text-indigo-800">
                <FolderOpen className="h-3 w-3" /> Documentos generales del contratista
              </h6>
              <p className="text-[11px] text-slate-500">Viven en la carpeta del contratista: aplican a todas sus cuentas de cobro, no solo a esta.</p>
              <ul className="mt-1 divide-y divide-slate-100 rounded-md border border-indigo-100 bg-indigo-50/40" aria-label="Documentos generales del contratista">
                {generales.map((doc) => <FilaDocumento key={doc.fileId} doc={doc} onAbrir={() => setVisor(doc.fileId)} />)}
              </ul>
            </div>
          )}
          {propios.length > 0 && (
            <div className="mt-2.5">
              {generales.length > 0 && <h6 className="text-[11px] font-semibold text-slate-600">Documentos de esta cuenta</h6>}
              <ul className="mt-1 divide-y divide-slate-100 rounded-md border border-slate-200 bg-white" aria-label="Archivos de la cuenta">
                {propios.map((doc) => <FilaDocumento key={doc.fileId} doc={doc} onAbrir={() => setVisor(doc.fileId)} />)}
              </ul>
            </div>
          )}
          <IbcPlanilla ibc={estado?.ibc ?? null} />
        </>
      )}

      {visor && estado && (
        <VisorDocumentos
          cuentaId={cuentaId}
          mes={mes}
          documentos={documentos}
          fileId={visor}
          canEdit={canEdit && !ocupado}
          onSelect={setVisor}
          onCorregir={(fileId, cambio) => void corregir(fileId, cambio)}
          onClose={() => setVisor(null)}
        />
      )}
    </section>
  );
};

const OPCIONES_TIPO: Opcion[] = [
  { value: '', label: 'Según el OCR' },
  ...[...TIPOS_DOCUMENTO, SIN_IDENTIFICAR].map((tipo) => ({ value: tipo, label: tipo })),
];

interface VisorProps {
  cuentaId: string;
  mes: string;
  documentos: DocumentoCuenta[];
  fileId: string;
  canEdit: boolean;
  onSelect: (fileId: string) => void;
  onCorregir: (fileId: string, cambio: { tipo?: string; releer?: boolean }) => void;
  onClose: () => void;
}

// Ventana para ver cada documento sin salir de la app: el archivo a la
// izquierda (lo descarga el servidor con la cuenta conectada) y lo que el OCR
// reconoció.
const VisorDocumentos: React.FC<VisorProps> = ({ cuentaId, mes, documentos, fileId, canEdit, onSelect, onCorregir, onClose }) => {
  const doc = documentos.find((d) => d.fileId === fileId) ?? null;
  const [archivo, setArchivo] = useState<{ url: string; tipo: string } | null>(null);
  const [errorArchivo, setErrorArchivo] = useState('');
  const [texto, setTexto] = useState<string | null>(null);
  const [verTexto, setVerTexto] = useState(false);
  const cerrarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { cerrarRef.current?.focus(); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setArchivo(null);
    setErrorArchivo('');
    setTexto(null);
    if (!doc?.sePuedeVer) return;
    let cancelado = false;
    let objectUrl = '';
    (async () => {
      try {
        const response = await fetch(`/api/catalogs?${new URLSearchParams({ kind: 'contratacionArchivo', cuentaId, fileId })}`);
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.errors?.[0] || 'No fue posible abrir el archivo.');
        }
        const blob = await response.blob();
        if (cancelado) return;
        objectUrl = URL.createObjectURL(blob);
        setArchivo({ url: objectUrl, tipo: blob.type });
      } catch (e) {
        if (!cancelado) setErrorArchivo(e instanceof Error ? e.message : 'No fue posible abrir el archivo.');
      }
    })();
    return () => { cancelado = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [cuentaId, fileId, doc?.sePuedeVer]);

  // Al volver a leerlo cambia el texto reconocido.
  useEffect(() => { setTexto(null); }, [doc?.leido, doc?.tipoOcr]);

  useEffect(() => {
    if (!verTexto || texto !== null || !doc?.leido) return;
    contratacionRequest<{ texto: string }>('GET', { kind: 'contratacionDocumentos', cuentaId, fileId })
      .then((data) => setTexto(data.texto))
      .catch((e) => setTexto(e instanceof Error ? `(${e.message})` : ''));
  }, [verTexto, texto, doc?.leido, cuentaId, fileId]);

  if (!doc) return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label={`Documentos de la cuenta de ${mes}`} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex h-full max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800" title={doc.nombre}>{doc.nombre}</h3>
          <GeneralAviso doc={doc} />
          {canEdit ? (
            <div className="w-56 text-xs">
              <ListaDesplegable
                label="Tipo de documento"
                value={doc.manual ? doc.tipo ?? '' : ''}
                opciones={OPCIONES_TIPO.map((o) => (o.value === '' ? { ...o, label: `Según el OCR${doc.tipoOcr ? `: ${doc.tipoOcr}` : ''}` } : o))}
                onChange={(tipo) => onCorregir(doc.fileId, { tipo })}
                className={INPUT}
              />
            </div>
          ) : <TipoChip doc={doc} />}
          {canEdit && doc.leido && (
            <button type="button" onClick={() => onCorregir(doc.fileId, { releer: true })} className={BOTON} title="Leer de nuevo con OCR"><RefreshCw className="h-3 w-3" /> Volver a leer</button>
          )}
          {doc.enlace && <a href={doc.enlace} target="_blank" rel="noreferrer" className={BOTON}><ExternalLink className="h-3 w-3" /> Abrir en Drive</a>}
          <button ref={cerrarRef} type="button" onClick={onClose} aria-label="Cerrar visor" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </header>

        <div className="flex min-h-0 flex-1">
          <nav className="hidden w-56 shrink-0 overflow-y-auto border-r border-slate-200 bg-slate-50 sm:block" aria-label="Otros documentos">
            {documentos.map((d) => (
              <button key={d.fileId} type="button" onClick={() => onSelect(d.fileId)} aria-current={d.fileId === fileId ? 'true' : undefined}
                className={`block w-full border-b border-slate-100 px-3 py-2 text-left ${d.fileId === fileId ? 'bg-blue-50' : 'hover:bg-white'}`}>
                <span className="block truncate text-xs! text-slate-700">{d.nombre}</span>
                <span className={`text-[11px] ${d.tipo === SIN_IDENTIFICAR ? 'text-amber-700' : 'text-blue-700'}`}>{d.tipo ?? 'Por leer'}</span>
                {d.general && <span className="ml-1 text-[11px] font-semibold text-indigo-700">· General</span>}
              </button>
            ))}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 bg-slate-100">
              {!doc.sePuedeVer && (
                <p className="p-6 text-sm text-slate-600">Este formato no se puede mostrar aquí. {doc.enlace && <a href={doc.enlace} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">Ábrelo en Drive</a>}</p>
              )}
              {doc.sePuedeVer && !archivo && !errorArchivo && <p className="flex items-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Abriendo el archivo…</p>}
              {errorArchivo && <p className="p-6 text-sm text-rose-700">{errorArchivo} {doc.enlace && <a href={doc.enlace} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">Abrir en Drive</a>}</p>}
              {archivo && (archivo.tipo.startsWith('image/')
                ? <div className="h-full overflow-auto p-4"><img src={archivo.url} alt={doc.nombre} className="mx-auto max-w-full shadow" /></div>
                : <iframe src={archivo.url} title={doc.nombre} className="h-full w-full border-0" />)}
            </div>
            <div className="border-t border-slate-200 px-4 py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <button type="button" onClick={() => setVerTexto((v) => !v)} disabled={!doc.leido} aria-expanded={verTexto} className="inline-flex items-center gap-1 text-xs! font-semibold! text-blue-700 hover:underline disabled:text-slate-400">
                  <ScanText className="h-3.5 w-3.5" /> {verTexto ? 'Ocultar texto reconocido' : 'Ver texto reconocido'}
                </button>
                <CedulaAviso doc={doc} />
                {doc.error && <span className="text-amber-700">{doc.error}</span>}
                {doc.alertas?.map((alerta) => <span key={alerta} className="font-medium text-amber-800">{alerta}</span>)}
              </div>
              {verTexto && (
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-2.5 font-sans text-[11px] text-slate-700">
                  {texto === null ? 'Cargando…' : texto || '(Sin texto)'}
                </pre>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
