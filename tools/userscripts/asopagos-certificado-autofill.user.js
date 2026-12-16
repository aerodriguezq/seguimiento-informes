// ==UserScript==
// @name         Autocompletar certificado de Asopagos (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      2.1.0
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

  const TAG = '[AsopagosAutofill]';
  const log = (...args) => console.log(TAG, ...args);
  log('script cargado en', location.href);

  const CLAVE = 'asopagos_cert_pendiente';
  const VIGENCIA_MS = 10 * 60 * 1000; // 10 minutos: tiempo de sobra para abrir el modal a mano

  const enFormulario = /\/descargarCertificacionPago\.jsp/i.test(location.pathname);
  log('¿es el formulario del certificado?', enFormulario, '-- pathname:', location.pathname);

  if (!enFormulario) {
    // Portada: guardar lo que venga en el fragmento, si trae algo.
    const hash = location.hash.replace(/^#/, '');
    log('fragmento de la URL (hash):', JSON.stringify(hash));
    if (!hash) {
      log('no hay datos en el fragmento -- no hago nada en la portada.');
      return;
    }
    const params = new URLSearchParams(hash);
    const cedula = params.get('cedula');
    const mes = params.get('mes');
    const anio = params.get('anio');
    log('datos leídos del fragmento:', { cedula, mes, anio });
    if (!cedula && !mes && !anio) {
      log('el fragmento no trae cedula/mes/anio -- no hago nada.');
      return;
    }
    GM_setValue(CLAVE, JSON.stringify({ cedula, mes, anio, ts: Date.now() }));
    log('guardado con GM_setValue. Abre el modal "Certificado de pago" ahora.');
    history.replaceState(null, '', location.pathname + location.search); // limpia el #... de la barra de direcciones
    return;
  }

  // Formulario del certificado (dentro del iframe del modal).
  const guardado = GM_getValue(CLAVE, '');
  log('leído de GM_getValue:', guardado || '(vacío)');
  if (!guardado) {
    log('no hay nada guardado -- no hay datos que poner.');
    return;
  }
  let datos;
  try {
    datos = JSON.parse(guardado);
  } catch (e) {
    log('ERROR: lo guardado no es JSON válido:', e);
    return;
  }
  const edadMs = datos ? Date.now() - datos.ts : null;
  log('datos parseados:', datos, '-- edad (ms):', edadMs);
  if (!datos || edadMs > VIGENCIA_MS) {
    log('datos vencidos o inválidos (más de 10 min) -- no los uso.');
    return;
  }

  function setValue(id, value) {
    if (value == null || value === '') {
      log(`setValue(${id}): valor vacío, se omite.`);
      return;
    }
    const el = document.getElementById(id);
    if (!el) {
      log(`setValue(${id}): NO se encontró el campo en el DOM.`);
      return;
    }
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    log(`setValue(${id}): puesto "${value}".`);
  }

  setValue('tipoID', 'CC'); // Cédula de ciudadanía: la misma convención que usa la app para SOI y Aportes en Línea
  setValue('numeroID', datos.cedula);
  setValue('ano', datos.anio);
  setValue('mes', datos.mes);
  log('listo.');
})();
