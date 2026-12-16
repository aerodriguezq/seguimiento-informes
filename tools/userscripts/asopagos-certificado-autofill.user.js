// ==UserScript==
// @name         Autocompletar certificado de Asopagos (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      3.0.0
// @description  Rellena cédula, año y mes en el formulario de "Consulta de certificación de pago" de Asopagos. El captcha de imagen y el botón "Consultar" los resuelve la persona.
// @match        https://www.enlace-apb.com/interssi/descargarCertificacionPago.jsp*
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

  let datos;
  try {
    const crudo = window.top.name;
    if (!crudo) return;
    datos = JSON.parse(crudo);
  } catch {
    return;
  }
  if (!datos || !datos.cedula) return;

  // Se limpia enseguida para que, si la persona reutiliza esta misma
  // pestaña más tarde para otra consulta sin pasar de nuevo por la app, no
  // queden puestos por error los datos de otra persona.
  try { window.top.name = ''; } catch { /* ignorar */ }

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
  setValue('mes', datos.mes);
})();
