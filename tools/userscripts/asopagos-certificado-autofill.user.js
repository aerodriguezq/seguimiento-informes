// ==UserScript==
// @name         Autocompletar certificado de Asopagos (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      2.0.0
// @description  Rellena cédula, año y mes en el formulario de "Consulta de certificación de pago" de Asopagos. El captcha de imagen y el botón "Consultar" los resuelve la persona.
// @match        https://www.enlace-apb.com/interssi/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

// El formulario del certificado (descargarCertificacionPago.jsp) solo carga
// bien cuando se llega por la portada (entrar directo a esa URL hace que
// Asopagos redirija de vuelta a la portada) -- así que los datos no pueden
// viajar en el fragmento (#...) hasta la página final, porque la persona
// tiene que pasar antes por la portada y abrir el modal "Certificado de
// pago" a mano. En vez de eso, este script hace de relevo:
//
// 1) En la portada (interssi/ o interssi/.plus), si el enlace trae datos en
//    el fragmento, los guarda con GM_setValue (con la hora, para no usar
//    datos viejos de una visita anterior) y limpia el fragmento de la URL.
// 2) El modal abre un iframe con el formulario real
//    (descargarCertificacionPago.jsp) -- Tampermonkey corre este MISMO
//    script ahí también (coincide el segundo @match), y ahí lee lo guardado
//    y llena los campos.
//
// Nunca toca el captcha de imagen (#captchaIn) ni el botón "Consultar"
// (#enviarConsRP) -- eso lo hace la persona.

(function () {
  'use strict';

  const CLAVE = 'asopagos_cert_pendiente';
  const VIGENCIA_MS = 10 * 60 * 1000; // 10 minutos: tiempo de sobra para abrir el modal a mano

  const enFormulario = /\/descargarCertificacionPago\.jsp/i.test(location.pathname);

  if (!enFormulario) {
    // Portada: guardar lo que venga en el fragmento, si trae algo.
    const hash = location.hash.replace(/^#/, '');
    if (!hash) return;
    const params = new URLSearchParams(hash);
    const cedula = params.get('cedula');
    const mes = params.get('mes');
    const anio = params.get('anio');
    if (!cedula && !mes && !anio) return;
    GM_setValue(CLAVE, JSON.stringify({ cedula, mes, anio, ts: Date.now() }));
    history.replaceState(null, '', location.pathname + location.search); // limpia el #... de la barra de direcciones
    return;
  }

  // Formulario del certificado (dentro del iframe del modal).
  const guardado = GM_getValue(CLAVE, '');
  if (!guardado) return;
  let datos;
  try {
    datos = JSON.parse(guardado);
  } catch {
    return;
  }
  if (!datos || Date.now() - datos.ts > VIGENCIA_MS) return;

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
