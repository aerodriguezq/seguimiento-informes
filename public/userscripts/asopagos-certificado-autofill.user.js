// ==UserScript==
// @name         Autocompletar certificado de Asopagos (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      3.2.0
// @description  Rellena cédula, año y mes en el formulario de "Consulta de certificación de pago" de Asopagos. El captcha de imagen y el botón "Consultar" los resuelve la persona.
// @match        https://www.enlace-apb.com/interssi/descargarCertificacionPago.jsp*
// @match        https://informes-egdn.vercel.app/*
// @match        https://seguimiento-informes.vercel.app/*
// @downloadURL  https://informes-egdn.vercel.app/userscripts/asopagos-certificado-autofill.user.js
// @updateURL    https://informes-egdn.vercel.app/userscripts/asopagos-certificado-autofill.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// Probado en vivo el 2026-12-17: Tampermonkey no corre ningún script en la
// portada de Asopagos (su propio ícono lo confirma: "no hay ningún script en
// ejecución" ahí), aunque sí corre aquí, dentro del formulario real -- por
// eso los datos no pueden pasar por el fragmento de la URL ni por
// GM_setValue/GM_getValue (que necesitarían correr también en la portada).
//
// En vez de eso, la app usa window.name: antes de abrir la pestaña de
// Asopagos, le pone los datos en window.name (ver abrirAsopagos en
// CertificadoAportes.tsx) -- esa propiedad sobrevive a cualquier navegación
// dentro de la MISMA pestaña (incluida la redirección que hace Asopagos de
// vuelta a su portada), sin depender de que ningún script corra ahí. Este
// script, corriendo adentro del iframe del formulario, lee
// window.top.name -- válido porque el iframe y la portada son el mismo
// origen (www.enlace-apb.com).
//
// Nunca toca el captcha de imagen (#captchaIn) ni el botón "Consultar"
// (#enviarConsRP) -- eso lo hace la persona.

(function () {
  'use strict';

  // En la app solo se avisa que este ayudante está instalado (la sección
  // "Certificado de aportes" muestra cómo instalarlo si no lo ve).
  if (/^((informes-egdn|seguimiento-informes)\.vercel\.app|localhost(:\d+)?)$/.test(location.host)) {
    document.documentElement.setAttribute('data-ayudante-asopagos', '3.2.0');
    window.dispatchEvent(new Event('ayudantes-portales'));
    return;
  }

  // Los datos se guardan también en sessionStorage (de este sitio y esta
  // pestaña): si el captcha falla, Asopagos recarga el formulario y, como
  // window.name ya se borró, sin esto quedaba vacío.
  const CLAVE = 'seguimiento-informes:asopagos';
  let datos = null;
  try {
    const crudo = window.top.name;
    const leido = crudo ? JSON.parse(crudo) : null;
    if (leido && leido.cedula) {
      datos = leido;
      // Se limpia enseguida para que, si la persona reutiliza esta pestaña
      // para otra consulta sin pasar por la app, no queden los datos de otra
      // persona.
      try { window.top.name = ''; } catch { /* ignorar */ }
      try { sessionStorage.setItem(CLAVE, JSON.stringify({ ...leido, recibido: Date.now() })); } catch { /* ignorar */ }
    }
  } catch { /* window.name de otro sitio */ }
  if (!datos) {
    try {
      const guardados = JSON.parse(sessionStorage.getItem(CLAVE) || 'null');
      if (guardados && Date.now() - guardados.recibido < 60 * 60 * 1000) datos = guardados;
    } catch { /* nada */ }
  }
  if (!datos || !datos.cedula) return;

  function setValue(id, value) {
    if (value == null || value === '') return;
    const el = document.getElementById(id);
    if (!el) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  setValue('tipoID', 'CC'); // Cédula de ciudadanía: la misma convención que usa la app para SOI y Aportes en Línea
  setValue('numeroID', datos.cedula);
  setValue('ano', datos.anio);
  setValue('mes', String(datos.mes).padStart(2, '0')); // las opciones reales son "01".."12"
})();
