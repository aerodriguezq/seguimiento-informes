// ==UserScript==
// @name         Autocompletar Aportes en Línea (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      1.0.0
// @description  Rellena cédula, EPS, fecha de expedición y período en el formulario de certificado de Aportes en Línea con los datos que trae el enlace de la app. El reCAPTCHA y el botón "Generar certificado" los resuelve la persona.
// @match        https://empresas.aportesenlinea.com/Autoservicio/CertificadoAportes.aspx*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// Los datos viajan en el FRAGMENTO de la URL (después de "#"), no en la
// query ni en el body: el fragmento nunca se manda al servidor de Aportes en
// Línea, solo lo lee el navegador (y este script). Ver CertificadoAportes.tsx
// (urlAportesEnLinea) para cómo se arma el enlace.
//
// IDs reales del formulario, confirmados viendo el sitio el 2026-12-16:
//   ctl00$contenido$ddlTipoIdent            -- tipo de documento (1 = Cédula de ciudadanía)
//   ctl00$contenido$tbNumeroIdentificacion  -- número de documento
//   ctl00$contenido$txtAdmin                -- EPS (texto libre, sin autocompletar real)
//   ctl00$contenido$txtFechaExp             -- fecha de expedición de la cédula (AAAA/MM/DD)
//   ctl00$contenido$ddlMesIni / ddlMesFin   -- mes del período (01-12)
//   ctl00$contenido$ddlAnioIni / ddlAnioFin -- año del período
//   ctl00$contenido$rdbActivo               -- "Activo" (ya viene marcado por defecto)
//   ctl00$contenido$btnCalcular             -- "Generar certificado" (nunca se toca)

(function () {
  'use strict';

  const hash = location.hash.replace(/^#/, '');
  if (!hash) return;

  const params = new URLSearchParams(hash);
  const cedula = params.get('cedula');
  const eps = params.get('eps');
  const fechaExp = params.get('fechaExp');
  const mes = params.get('mes');
  const anio = params.get('anio');
  if (!cedula && !eps && !fechaExp && !mes && !anio) return;

  function setValue(id, value) {
    if (value == null || value === '') return;
    const el = document.getElementById(id);
    if (!el) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  setValue('contenido_ddlTipoIdent', '1'); // Cédula de ciudadanía: la misma convención que usa la app para ACH SOI
  setValue('contenido_tbNumeroIdentificacion', cedula);
  setValue('contenido_txtAdmin', eps);
  setValue('contenido_txtFechaExp', fechaExp);
  setValue('contenido_ddlMesIni', mes);
  setValue('contenido_ddlMesFin', mes);
  setValue('contenido_ddlAnioIni', anio);
  setValue('contenido_ddlAnioFin', anio);

  const activo = document.getElementById('contenido_rdbActivo');
  if (activo && !activo.checked) {
    activo.checked = true;
    activo.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // A propósito, este script NUNCA toca el reCAPTCHA ni el botón "Generar
  // certificado" -- eso lo hace la persona, revisando que los datos hayan
  // quedado bien puestos antes de dar clic.
})();
