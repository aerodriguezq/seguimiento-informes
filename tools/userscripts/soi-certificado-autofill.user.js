// ==UserScript==
// @name         Autocompletar certificado de ACH SOI (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      1.0.0
// @description  Rellena cédula, EPS, mes y año en el formulario de "Certificado de aportes" de ACH SOI. La descarga del PDF la hace la persona.
// @match        https://servicio.nuevosoi.com.co/soi/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// Desde el 2026-12-16, ACH SOI pide verificar el navegador (Radware:
// "Verifying your browser before proceeding...") y la consulta automática
// desde el servidor de la app ya no pasa. En el navegador de la persona la
// verificación pasa sola; después, este script deja el formulario lleno.
//
// Los datos llegan por window.name (ver abrirSOI en CertificadoAportes.tsx):
// la app los pone antes de abrir la pestaña y sobreviven a la recarga que
// hace la verificación dentro de la misma pestaña. En la página de
// verificación todavía no hay formulario: el script espera a que aparezca y
// solo entonces usa los datos y los borra.
//
// Los nombres de los campos son los que el formulario envía (los mismos que
// la consulta automática mandaba con éxito, ver contratacion-certificados.ts).

(function () {
  'use strict';

  let datos;
  try {
    datos = JSON.parse(window.name || 'null');
  } catch {
    return;
  }
  if (!datos || datos.app !== 'seguimiento-informes' || datos.portal !== 'soi' || !datos.cedula) return;

  const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const campo = (nombre) => document.getElementsByName(nombre)[0] || null;

  function poner(nombre, valor) {
    const el = campo(nombre);
    if (!el || valor == null || valor === '') return false;
    if (el.tagName === 'SELECT') {
      const opcion = [...el.options].find((o) => o.value === String(valor)) || [...el.options].find((o) => o.value === String(valor).padStart(2, '0'));
      if (!opcion) return false;
      el.value = opcion.value;
    } else {
      el.value = valor;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // EPS: exacta primero; si no, la que contenga (o esté contenida en) el nombre.
  function ponerEps(eps) {
    const el = campo('administradoraSalud');
    const buscado = normalizar(eps);
    if (!el || !buscado) return false;
    const opciones = [...el.options].filter((o) => o.value);
    const opcion = opciones.find((o) => normalizar(o.textContent) === buscado)
      || opciones.find((o) => normalizar(o.textContent).includes(buscado) || buscado.includes(normalizar(o.textContent)));
    if (!opcion) return false;
    el.value = opcion.value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function aviso(texto, ok) {
    const caja = document.createElement('div');
    caja.textContent = texto;
    caja.style.cssText = `position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;max-width:560px;padding:10px 14px;border-radius:8px;font:13px/1.4 sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);color:#fff;background:${ok ? '#047857' : '#b45309'}`;
    caja.addEventListener('click', () => caja.remove());
    document.body.appendChild(caja);
    setTimeout(() => caja.remove(), 15000);
  }

  function llenar() {
    if (!campo('administradoraSalud') || !campo('numeroDocumentoCotizante')) return false;
    // Se borran enseguida: si la pestaña se reutiliza para otra consulta, no
    // quedan puestos los datos de esta persona.
    window.name = '';
    poner('tipoDocumentoCotizante', '1'); // Cédula de ciudadanía, como en la consulta automática
    poner('numeroDocumentoCotizante', datos.cedula);
    // El servidor de ACH SOI también exige los del panel de Planillas.
    poner('tipoDocumento', '1');
    poner('numeroDocumento', datos.cedula);
    const eps = ponerEps(datos.eps);
    const mes = poner('periodoLiqSaludMes', datos.mes);
    const anio = poner('periodoLiqSaludAnnio', datos.anio);
    campo('administradoraSalud').scrollIntoView({ block: 'center' });
    const faltan = [!eps && `EPS ("${datos.eps || 'sin EPS en la app'}")`, !mes && 'mes', !anio && 'año'].filter(Boolean);
    aviso(faltan.length
      ? `Seguimiento de Informes: llené la cédula ${datos.cedula}. Revisa y elige a mano: ${faltan.join(', ')}. Luego descarga el PDF.`
      : `Seguimiento de Informes: listo (cédula ${datos.cedula}, ${datos.mes}/${datos.anio}). Solo falta descargar el PDF del certificado.`, faltan.length === 0);
    return true;
  }

  if (llenar()) return;
  // Página de verificación o formulario aún cargando: se espera hasta 60 s.
  const observador = new MutationObserver(() => { if (llenar()) observador.disconnect(); });
  observador.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => observador.disconnect(), 60000);
})();
