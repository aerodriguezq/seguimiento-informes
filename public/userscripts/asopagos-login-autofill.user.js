// ==UserScript==
// @name         Autocompletar login de Asopagos (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      1.0.1
// @description  Rellena el usuario y la clave en la pantalla de inicio de sesión de Asopagos/Interssi. El captcha (la imagen de 4 caracteres) y el botón de entrar los resuelve la persona.
// @match        https://www.enlace-apb.com/interssi/*
// @downloadURL  https://informes-egdn.vercel.app/userscripts/asopagos-login-autofill.user.js
// @updateURL    https://informes-egdn.vercel.app/userscripts/asopagos-login-autofill.user.js
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

// A diferencia de Aportes en Línea (que es un dato público por contratista:
// cédula, EPS...), acá no hay nada que venga de la app -- es un solo usuario
// y clave de la empresa para entrar al portal. Por eso este script los pide
// UNA vez y los guarda con GM_setValue: eso vive solo en el almacenamiento
// local de Tampermonkey en ESTE navegador, nunca en el repo, nunca en un
// enlace, nunca pasa por nuestro servidor. Si cambia la clave, usa el menú
// de Tampermonkey ("Cambiar usuario/clave de Asopagos") para actualizarla,
// nunca la escribas directamente en este archivo si lo vas a compartir o
// subir a algún lado.
//
// Igual que con Aportes en Línea: este script NUNCA toca el campo del
// captcha ni el botón de entrar (#bt-login) -- eso lo hace la persona,
// leyendo la imagen y dando clic ella misma.

(function () {
  'use strict';

  const CLAVE_USUARIO = 'asopagos_usuario';
  const CLAVE_CLAVE = 'asopagos_clave';

  function pedirCredencial(mensaje, actual) {
    const valor = prompt(mensaje, actual || '');
    return valor === null ? actual : valor.trim();
  }

  GM_registerMenuCommand('Cambiar usuario de Asopagos', () => {
    GM_setValue(CLAVE_USUARIO, pedirCredencial('Usuario de Asopagos:', GM_getValue(CLAVE_USUARIO, '')));
  });
  GM_registerMenuCommand('Cambiar clave de Asopagos', () => {
    GM_setValue(CLAVE_CLAVE, pedirCredencial('Clave de Asopagos:', ''));
  });

  const usuarioField = document.getElementById('username2');
  const claveField = document.getElementById('password2');
  if (!usuarioField || !claveField) return; // no es la pantalla de login (p.ej. ya adentro del portal)

  let usuario = GM_getValue(CLAVE_USUARIO, '');
  let clave = GM_getValue(CLAVE_CLAVE, '');

  if (!usuario) {
    usuario = pedirCredencial('Usuario de Asopagos (queda guardado solo en este navegador):', '');
    if (usuario) GM_setValue(CLAVE_USUARIO, usuario);
  }
  if (!clave) {
    clave = pedirCredencial('Clave de Asopagos (queda guardada solo en este navegador):', '');
    if (clave) GM_setValue(CLAVE_CLAVE, clave);
  }

  function setValue(el, value) {
    if (!value) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  setValue(usuarioField, usuario);
  setValue(claveField, clave);
})();
