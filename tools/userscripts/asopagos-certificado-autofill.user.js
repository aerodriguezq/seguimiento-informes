// ==UserScript==
// @name         Autocompletar certificado de Asopagos (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      1.0.0
// @description  Rellena cédula, año y mes en el formulario de "Consulta de certificación de pago" de Asopagos. El captcha de imagen y el botón "Consultar" los resuelve la persona.
// @match        https://www.enlace-apb.com/interssi/descargarCertificacionPago.jsp*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// Ojo: este formulario (descargarCertificacionPago.jsp) NO necesita login --
// es independiente del usuario/clave de Asopagos (eso solo hace falta para
// "Paga tu planilla" y otras funciones, ver asopagos-login-autofill.user.js).
// Solo pide un captcha de imagen propio (#captchaIn), que este script nunca
// toca -- igual que con Aportes en Línea, los datos viajan en el FRAGMENTO
// de la URL (después de "#"), que nunca llega al servidor de Asopagos.
//
// Campos reales del formulario (bloque "Seguridad social", el que queda
// marcado por defecto):
//   tipoID        -- tipo de documento del cotizante (CC = Cédula de Ciudadanía)
//   numeroID      -- número de documento
//   ano           -- año (aaaa)
//   mes           -- mes (01-12)
//   tipoReporte   -- "sinValores" (reporte de pago sin valores) ya viene por defecto
//   captchaIn     -- el captcha de imagen (nunca se toca)
//   enviarConsRP  -- botón "Consultar" (nunca se toca)

(function () {
  'use strict';

  const hash = location.hash.replace(/^#/, '');
  if (!hash) return;

  const params = new URLSearchParams(hash);
  const cedula = params.get('cedula');
  const mes = params.get('mes');
  const anio = params.get('anio');
  if (!cedula && !mes && !anio) return;

  function setValue(id, value) {
    if (value == null || value === '') return;
    const el = document.getElementById(id);
    if (!el) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  setValue('tipoID', 'CC'); // Cédula de ciudadanía: la misma convención que usa la app para SOI y Aportes en Línea
  setValue('numeroID', cedula);
  setValue('ano', anio);
  setValue('mes', mes);

  // A propósito, este script NUNCA toca el captcha (#captchaIn) ni el botón
  // "Consultar" (#enviarConsRP) -- eso lo hace la persona.
})();
