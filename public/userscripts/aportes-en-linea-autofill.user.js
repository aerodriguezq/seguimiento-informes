// ==UserScript==
// @name         Autocompletar Aportes en Línea (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      1.2.0
// @description  Rellena cédula, EPS, fecha de expedición y período en el formulario de certificado de Aportes en Línea con los datos que trae el enlace de la app. El reCAPTCHA y el botón "Generar certificado" los resuelve la persona.
// @match        https://empresas.aportesenlinea.com/Autoservicio/CertificadoAportes.aspx*
// @match        https://informes-egdn.vercel.app/*
// @match        https://seguimiento-informes.vercel.app/*
// @downloadURL  https://informes-egdn.vercel.app/userscripts/aportes-en-linea-autofill.user.js
// @updateURL    https://informes-egdn.vercel.app/userscripts/aportes-en-linea-autofill.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// Los datos viajan en el FRAGMENTO de la URL (después de "#"), que nunca se
// manda al servidor de Aportes en Línea (ver urlAportesEnLinea en
// CertificadoAportes.tsx). Se copian a sessionStorage de esta pestaña porque
// la página es de ASP.NET: si hace un postback (p. ej. al cambiar el tipo de
// documento), se recarga sin el fragmento y sin esto se perdían los datos.
//
// IDs y valores reales del formulario, confirmados viendo el sitio el
// 2026-12-16:
//   contenido_ddlTipoIdent            -- tipo de documento (1 = Cédula de ciudadanía)
//   contenido_tbNumeroIdentificacion  -- número de documento
//   contenido_txtAdmin                -- EPS (texto libre)
//   contenido_txtFechaExp             -- fecha de expedición de la cédula (AAAA/MM/DD)
//   contenido_ddlMesIni / ddlMesFin   -- mes: los VALORES son "1".."12" (se ven "01".."12")
//   contenido_ddlAnioIni / ddlAnioFin -- año ("1994"...)
//   contenido_rdbActivo               -- "Activo" (ya viene marcado)
//   contenido_btnCalcular             -- "Generar certificado" (nunca se toca)
//
// Antes (1.0.0) el mes se ponía como "01": esa opción no existe y el mes
// quedaba sin elegir. Ahora se prueba "1" y, si no, "01".

(function () {
  'use strict';

  // En la app solo se avisa que este ayudante está instalado (la sección
  // "Certificado de aportes" muestra cómo instalarlo si no lo ve).
  if (/^((informes-egdn|seguimiento-informes)\.vercel\.app|localhost(:\d+)?)$/.test(location.host)) {
    document.documentElement.setAttribute('data-ayudante-aportesenlinea', '1.2.0');
    window.dispatchEvent(new Event('ayudantes-portales'));
    return;
  }

  const CLAVE = 'seguimiento-informes:aportesenlinea';
  const VIGENCIA_MS = 60 * 60 * 1000;

  function leerDatos() {
    const hash = location.hash.replace(/^#/, '');
    const params = new URLSearchParams(hash);
    if (params.get('cedula')) {
      const datos = Object.fromEntries(['cedula', 'eps', 'fechaExp', 'mes', 'anio'].map((k) => [k, params.get(k) || '']));
      try { sessionStorage.setItem(CLAVE, JSON.stringify({ ...datos, recibido: Date.now() })); } catch { /* nada */ }
      history.replaceState(null, '', location.pathname + location.search); // que no quede la cédula en la barra
      return datos;
    }
    try {
      const guardados = JSON.parse(sessionStorage.getItem(CLAVE) || 'null');
      if (guardados && Date.now() - guardados.recibido < VIGENCIA_MS) return guardados;
    } catch { /* nada */ }
    return null;
  }

  const datos = leerDatos();
  if (!datos) return;

  function poner(id, valores) {
    const el = document.getElementById(id);
    if (!el) return false;
    for (const valor of valores) {
      if (valor == null || valor === '') continue;
      if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === String(valor))) continue;
      if (el.value === String(valor)) return true; // no disparar postbacks de más
      el.value = String(valor);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }

  const mes = datos.mes ? String(Number(datos.mes)) : '';
  const mesConCero = mes.padStart(2, '0');
  const hecho = {
    tipo: poner('contenido_ddlTipoIdent', ['1']), // Cédula de ciudadanía
    cedula: poner('contenido_tbNumeroIdentificacion', [datos.cedula]),
    eps: poner('contenido_txtAdmin', [datos.eps]),
    fecha: poner('contenido_txtFechaExp', [datos.fechaExp]),
    mesIni: poner('contenido_ddlMesIni', [mes, mesConCero]),
    mesFin: poner('contenido_ddlMesFin', [mes, mesConCero]),
    anioIni: poner('contenido_ddlAnioIni', [datos.anio]),
    anioFin: poner('contenido_ddlAnioFin', [datos.anio]),
  };
  if (!document.getElementById('contenido_tbNumeroIdentificacion')) return; // no es la página del formulario

  const activo = document.getElementById('contenido_rdbActivo');
  if (activo && !activo.checked) {
    activo.checked = true;
    activo.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const faltan = [
    !hecho.eps && 'la EPS',
    !hecho.fecha && 'la fecha de expedición de la cédula',
    !(hecho.mesIni && hecho.mesFin) && 'el mes',
    !(hecho.anioIni && hecho.anioFin) && 'el año',
  ].filter(Boolean);
  const caja = document.createElement('div');
  caja.setAttribute('role', 'status');
  caja.textContent = faltan.length
    ? `Seguimiento de Informes: llené la cédula ${datos.cedula}. Completa a mano ${faltan.join(', ')}; luego el reCAPTCHA y «Generar certificado».`
    : `Seguimiento de Informes: listo (cédula ${datos.cedula}, ${mesConCero}/${datos.anio}). Falta el reCAPTCHA y «Generar certificado».`;
  caja.style.cssText = `position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:600px;padding:10px 14px;border-radius:8px;font:13px/1.45 sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);color:#fff;cursor:pointer;background:${faltan.length ? '#b45309' : '#047857'}`;
  caja.title = 'Clic para cerrar';
  caja.addEventListener('click', () => caja.remove());
  document.body.appendChild(caja);

  // A propósito, este script NUNCA toca el reCAPTCHA ni el botón "Generar
  // certificado": eso lo hace la persona, revisando los datos antes.
})();
