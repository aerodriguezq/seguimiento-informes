// ==UserScript==
// @name         Autocompletar certificado de ACH SOI (Seguimiento de Informes)
// @namespace    seguimiento-informes
// @version      2.5.0
// @description  Llena cédula, EPS, mes y año en "Certificado de aportes" de ACH SOI y, al descargar el PDF, lo manda a la app para que lo suba a la carpeta de Drive de la cuenta.
// @match        https://servicio.nuevosoi.com.co/soi/*
// @match        https://informes-egdn.vercel.app/*
// @match        https://seguimiento-informes.vercel.app/*
// @downloadURL  https://informes-egdn.vercel.app/userscripts/soi-certificado-autofill.user.js
// @updateURL    https://informes-egdn.vercel.app/userscripts/soi-certificado-autofill.user.js
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// ==/UserScript==

// Cómo funciona (ver CertificadoAportes.tsx, abrirSOI y recibirCertificado):
//
// 1. La app abre esta pestaña con los datos en window.name (sobrevive a la
//    verificación de navegador de ACH SOI, que recarga la pestaña). Aquí se
//    pasan a sessionStorage -- de esta pestaña y de este sitio -- para que
//    sigan disponibles si ACH SOI recarga la página (p. ej. al mostrar un
//    error) y se borran de window.name. Si no llegan (la verificación de
//    ACH SOI pasa por otro sitio y Chrome puede borrar window.name en el
//    camino), se le piden a la pestaña de la app que abrió esta (opener).
//    Si aun así no hay datos, se avisa en la página: nunca queda en silencio.
// 2. Cuando aparece el formulario, se llena. Si ACH SOI lo limpia (su página
//    tiene una función que deja en blanco estos campos), se vuelve a llenar.
// 3. El botón "Descargar PDF" de ACH SOI cambia la dirección del formulario
//    y lo envía con form.submit() (función accionEnLinea de su functions.js,
//    vista el 2026-12-14). Este script hace ese mismo envío con fetch: si la
//    respuesta es el PDF (o un .zip con el PDF), lo descarga igual en el
//    equipo y además se lo manda a la pestaña de la app (window.opener), que
//    lo sube a Drive y responde si quedó. Si la respuesta no es un PDF (un
//    error de ACH SOI), se deja que el formulario se envíe normal para que
//    se vea el mensaje de ACH SOI.
//
// Nombres de los campos y valores de las opciones: los del formulario real
// (2026-12-14): mes "1".."12" (y " " = sin elegir), año "2003".., EPS con
// el código al inicio ("EPS002 - SALUD TOTAL", "EPS037 -  NUEVA E.P.S").

(function () {
  'use strict';

  // En la app solo se avisa que este ayudante está instalado (la sección
  // "Certificado de aportes" muestra cómo instalarlo si no lo ve).
  if (/^((informes-egdn|seguimiento-informes)\.vercel\.app|localhost(:\d+)?)$/.test(location.host)) {
    document.documentElement.setAttribute('data-ayudante-soi', '2.5.0');
    window.dispatchEvent(new Event('ayudantes-portales'));
    return;
  }

  // Solo se le entrega el PDF a la app en estos sitios.
  const ORIGENES_APP = [/^https:\/\/informes-egdn\.vercel\.app$/, /^https:\/\/seguimiento-informes\.vercel\.app$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
  const CLAVE = 'seguimiento-informes:soi';
  const VIGENCIA_MS = 3 * 60 * 60 * 1000;

  function guardar(desdeApp) {
    const datos = { ...desdeApp, recibido: Date.now() };
    try { sessionStorage.setItem(CLAVE, JSON.stringify(datos)); } catch { /* sin sessionStorage solo se pierde al recargar */ }
    return datos;
  }

  function leerDatos() {
    try {
      const desdeApp = JSON.parse(window.name || 'null');
      if (desdeApp && desdeApp.app === 'seguimiento-informes' && desdeApp.portal === 'soi' && desdeApp.cedula) {
        window.name = '';
        return guardar(desdeApp);
      }
    } catch { /* window.name de otro sitio: no es para nosotros */ }
    try {
      const guardados = JSON.parse(sessionStorage.getItem(CLAVE) || 'null');
      if (guardados && Date.now() - guardados.recibido < VIGENCIA_MS) return guardados;
      sessionStorage.removeItem(CLAVE);
    } catch { /* nada guardado */ }
    return null;
  }

  // La pestaña de la app que abrió esta. Si el formulario estuviera dentro
  // de un marco, es la que abrió la ventana principal.
  function ventanaDeLaApp() {
    try {
      const app = window.opener || (window.top !== window ? window.top.opener : null);
      return app && !app.closed ? app : null;
    } catch {
      return null;
    }
  }

  // Plan B: pedirle los datos a la app. Responde solo a ACH SOI, con el
  // último pedido pendiente de esa pestaña.
  function pedirALaApp() {
    const app = ventanaDeLaApp();
    if (!app) return Promise.resolve(null);
    return new Promise((resolve) => {
      let intentos = 0;
      let reloj = null;
      const terminar = (respuesta) => {
        clearInterval(reloj);
        window.removeEventListener('message', alResponder);
        resolve(respuesta);
      };
      function alResponder(e) {
        if (e.source !== app || !ORIGENES_APP.some((re) => re.test(e.origin))) return;
        if (!e.data || e.data.app !== 'seguimiento-informes' || e.data.tipo !== 'soi-datos') return;
        const recibidos = e.data.datos;
        terminar(recibidos && recibidos.cedula ? guardar({ ...recibidos, origen: e.origin }) : null);
      }
      const pedir = () => {
        try { app.postMessage({ app: 'seguimiento-informes', tipo: 'soi-pedir-datos' }, '*'); } catch { /* pestaña cerrada */ }
      };
      window.addEventListener('message', alResponder);
      reloj = setInterval(() => { if (++intentos >= 6) terminar(null); else pedir(); }, 1000);
      pedir();
    });
  }

  let datos = leerDatos();
  const olvidar = () => { try { sessionStorage.removeItem(CLAVE); } catch { /* nada */ } };

  const normalizar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.]/g, '').replace(/\s+/g, ' ').trim();
  const campo = (nombre) => document.getElementById(nombre) || document.getElementsByName(nombre)[0] || null;

  // ---- Aviso en la página -------------------------------------------------
  let caja = null;
  function aviso(texto, tono) {
    if (!document.body) return;
    if (!caja) {
      caja = document.createElement('div');
      caja.setAttribute('role', 'status');
      caja.title = 'Clic para cerrar';
      caja.addEventListener('click', () => { caja.remove(); caja = null; });
    }
    caja.textContent = `Seguimiento de Informes: ${texto}`;
    const fondo = { ok: '#047857', aviso: '#b45309', info: '#1d4ed8' }[tono] || '#1d4ed8';
    caja.style.cssText = `position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:600px;padding:10px 14px;border-radius:8px;font:13px/1.45 sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);color:#fff;cursor:pointer;background:${fondo}`;
    if (!caja.isConnected) document.body.appendChild(caja);
  }

  // ---- Llenado ------------------------------------------------------------
  function elegir(el, valores) {
    if (!el) return false;
    for (const valor of valores) {
      if (valor == null || valor === '') continue;
      if (el.tagName === 'SELECT') {
        const opcion = [...el.options].find((o) => o.value.trim() === String(valor));
        if (!opcion) continue;
        el.value = opcion.value;
      } else {
        el.value = String(valor);
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }

  // La EPS: por el código con que empieza cada opción ("EPS002 - ..."); si
  // no, por el nombre, prefiriendo las del régimen contributivo (las "SUBS"
  // son del subsidiado).
  // Primero la opción con el código de la administradora que trae la
  // planilla (datos.epsCodigoPlanilla, p. ej. "ESSC07"): es la EPS y el
  // régimen exactos a los que se pagó. Si no, la opción con el nombre EXACTO
  // que manda la app (datos.epsSoi, tomado de la lista de ACH SOI). Si
  // tampoco está, se busca por código y nombre y el aviso pide revisarla.
  const textoOpcion = (o) => o.text.replace(/\s+/g, ' ').trim().toUpperCase();
  const codigoDeOpcion = (o) => (textoOpcion(o).match(/^([A-Z]{3,5}\d{1,3})\s*-/) || [])[1] || null;
  function opcionExacta() {
    const el = campo('administradoraSalud');
    if (!el) return null;
    const opciones = [...el.options];
    const codigo = String(datos.epsCodigoPlanilla || '').replace(/[\s-]/g, '').toUpperCase();
    const porCodigo = codigo ? opciones.find((o) => codigoDeOpcion(o) === codigo) : null;
    if (porCodigo) return porCodigo;
    if (!datos.epsSoi) return null;
    const buscada = String(datos.epsSoi).replace(/\s+/g, ' ').trim().toUpperCase();
    return opciones.find((o) => textoOpcion(o) === buscada) || null;
  }

  function opcionEps() {
    const exacta = opcionExacta();
    if (exacta) return exacta;
    const el = campo('administradoraSalud');
    if (!el) return null;
    const opciones = [...el.options].filter((o) => o.value.trim() && o.value !== '0');
    const subsidiada = (o) => /\bsubs\b/.test(normalizar(o.textContent));
    const sinEspacios = (t) => normalizar(t).replace(/[\s-]/g, '');
    const porCodigo = (lista) => {
      for (const codigo of datos.epsCodigos || []) {
        const opcion = lista.find((o) => sinEspacios(o.textContent).startsWith(sinEspacios(codigo)));
        if (opcion) return opcion;
      }
      return null;
    };
    const buscado = normalizar(datos.eps).replace(/\b(eps|eps-s|epss|ess|sa|sas)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const nombre = (o) => normalizar(o.textContent).replace(/^[a-z]{3,5}\d{1,3}\s*-?\s*/, '');
    const porNombre = (lista) => (buscado ? lista.find((o) => nombre(o).includes(buscado)) || null : null);
    const contributivas = opciones.filter((o) => !subsidiada(o));
    return porCodigo(contributivas) || porNombre(contributivas) || porCodigo(opciones) || porNombre(opciones);
  }

  function llenar() {
    const eps = opcionEps();
    elegir(campo('tipoDocumentoCotizante'), ['1']); // Cédula de ciudadanía
    elegir(campo('numeroDocumentoCotizante'), [datos.cedula]);
    // El servidor de ACH SOI también exige los del panel de Planillas.
    elegir(campo('tipoDocumento'), ['1']);
    elegir(campo('numeroDocumento'), [datos.cedula]);
    const okEps = eps ? elegir(campo('administradoraSalud'), [eps.value]) : false;
    const mes = String(Number(datos.mes));
    const okMes = elegir(campo('periodoLiqSaludMes'), [mes, mes.padStart(2, '0')]);
    const okAnio = elegir(campo('periodoLiqSaludAnnio'), [datos.anio]);
    return { eps: okEps ? eps.text.replace(/\s+/g, ' ').trim() : null, exacta: Boolean(eps && eps === opcionExacta()), okMes, okAnio };
  }

  const formularioListo = () => campo('administradoraSalud') && campo('numeroDocumentoCotizante');
  let rellenos = 0;

  function iniciar() {
    const r = llenar();
    const faltan = [!r.eps && `la EPS ("${[datos.epsCodigoPlanilla, datos.eps].filter(Boolean).join(' - ') || 'sin EPS en la app'}")`, !r.okMes && 'el mes', !r.okAnio && 'el año'].filter(Boolean);
    const periodo = `${String(datos.mes).padStart(2, '0')}/${datos.anio}`;
    // La EPS se eligió, pero no por el nombre exacto: que la persona la revise.
    const revisarEps = r.eps && !r.exacta
      ? ` Ojo: no encontré en ACH SOI la EPS exacta${datos.epsCodigoPlanilla ? ` (código ${datos.epsCodigoPlanilla} de la planilla)` : datos.epsSoi ? ` «${datos.epsSoi}»` : ''}; elegí «${r.eps}» por parecido: revísala.`
      : '';
    aviso(faltan.length
      ? `llené la cédula ${datos.cedula}. Elige a mano ${faltan.join(', ')} y luego «Descargar PDF».`
      : `listo: cédula ${datos.cedula}, ${r.eps}, ${periodo}. Dale «Descargar PDF» en Certificado de aportes: se sube solo a Drive.${revisarEps}`, faltan.length || revisarEps ? 'aviso' : 'ok');
    campo('numeroDocumentoCotizante').scrollIntoView({ block: 'center' });

    // Si ACH SOI deja los campos en blanco (al cambiar de pestaña dentro de
    // la página, por ejemplo), se vuelven a poner.
    const vigilante = setInterval(() => {
      const ced = campo('numeroDocumentoCotizante');
      const eps = campo('administradoraSalud');
      if (!ced || !eps) return;
      if (!ced.value && !eps.value.trim() && rellenos < 10) {
        rellenos++;
        llenar();
      }
    }, 800);
    setTimeout(() => clearInterval(vigilante), 10 * 60 * 1000);
  }

  // ---- Captura del PDF ----------------------------------------------------
  const deshabilitadosAlCargar = new Set([...document.querySelectorAll('button:disabled, input:disabled')]);
  function rehabilitarBotones() {
    for (const el of document.querySelectorAll('button:disabled, input[type=button]:disabled, input[type=submit]:disabled')) {
      if (!deshabilitadosAlCargar.has(el)) el.disabled = false;
    }
  }

  const empiezaCon = (buffer, texto) => {
    const bytes = new Uint8Array(buffer, 0, Math.min(texto.length, buffer.byteLength));
    return bytes.length === texto.length && [...texto].every((c, i) => bytes[i] === c.charCodeAt(0));
  };

  // El PDF dentro de un .zip (ACH SOI a veces lo entrega así), sin
  // librerías: se lee el directorio central y se descomprime con
  // DecompressionStream.
  async function pdfDeZip(buffer) {
    const v = new DataView(buffer);
    let fin = -1;
    for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) return null;
    const total = v.getUint16(fin + 10, true);
    let p = v.getUint32(fin + 16, true);
    for (let n = 0; n < total; n++) {
      if (v.getUint32(p, true) !== 0x02014b50) return null;
      const metodo = v.getUint16(p + 10, true);
      const comprimido = v.getUint32(p + 20, true);
      const largoNombre = v.getUint16(p + 28, true);
      const largoExtra = v.getUint16(p + 30, true);
      const largoComentario = v.getUint16(p + 32, true);
      const local = v.getUint32(p + 42, true);
      const nombre = new TextDecoder().decode(new Uint8Array(buffer, p + 46, largoNombre));
      p += 46 + largoNombre + largoExtra + largoComentario;
      if (!/\.pdf$/i.test(nombre)) continue;
      const inicio = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const contenido = new Uint8Array(buffer, inicio, comprimido);
      if (metodo === 0) return contenido.slice().buffer;
      if (metodo !== 8) return null;
      return new Response(new Blob([contenido]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    }
    return null;
  }

  function descargarEnEquipo(pdf, nombre) {
    const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function enviarALaApp(pdf, consulta, nombre, nota = '') {
    const origen = String(datos.origen || '');
    const app = ventanaDeLaApp();
    if (!ORIGENES_APP.some((re) => re.test(origen)) || !app || app.closed) {
      aviso(`descargué «${nombre}», pero no encontré abierta la pestaña de la app que abrió ACH SOI. Súbelo a mano a la carpeta de Drive de la cuenta.`, 'aviso');
      return;
    }
    let respondio = false;
    const alResponder = (e) => {
      if (e.origin !== origen || !e.data || e.data.app !== 'seguimiento-informes' || e.data.tipo !== 'certificado-resultado' || e.data.token !== datos.token) return;
      respondio = true;
      if (e.data.estado === 'subiendo') {
        aviso('subiendo el certificado a Drive…', 'info');
        return;
      }
      window.removeEventListener('message', alResponder);
      if (e.data.ok) {
        olvidar();
        aviso(`listo: «${e.data.nombreArchivo}» quedó en la carpeta de Drive de la cuenta${e.data.reemplazado ? ' (reemplazó al que había)' : ''}.${nota} Ya puedes cerrar esta pestaña.`, nota ? 'aviso' : 'ok');
      } else {
        aviso(`no se pudo subir a Drive: ${e.data.mensaje} El PDF quedó descargado en tu equipo.`, 'aviso');
      }
    };
    window.addEventListener('message', alResponder);
    app.postMessage({ app: 'seguimiento-informes', tipo: 'certificado-pdf', token: datos.token, ...consulta, pdf }, origen);
    aviso('enviando el certificado a la app…', 'info');
    setTimeout(() => {
      if (respondio) return;
      window.removeEventListener('message', alResponder);
      aviso(`la app no respondió (¿recargaste o cerraste su pestaña?). «${nombre}» quedó descargado: súbelo a mano a la carpeta de Drive de la cuenta.`, 'aviso');
    }, 20000);
  }

  // Lo que pasó en el último intento, para mostrarlo después de que ACH SOI
  // cargue su página con el mensaje de error (este aviso se perdería).
  const CLAVE_INTENTO = 'seguimiento-informes:soi-intento';
  const recordarIntento = (texto) => { try { sessionStorage.setItem(CLAVE_INTENTO, texto); } catch { /* nada */ } };
  function avisoPendiente() {
    try {
      const texto = sessionStorage.getItem(CLAVE_INTENTO);
      sessionStorage.removeItem(CLAVE_INTENTO);
      return texto;
    } catch {
      return null;
    }
  }

  const mm = (mes, anio) => `${String(mes).padStart(2, '0')}/${anio}`;
  const mesVecino = (mes, anio, paso) => {
    const fecha = new Date(anio, mes - 1 + paso, 1);
    return { mes: fecha.getMonth() + 1, anio: fecha.getFullYear() };
  };

  // Un envío del formulario con el período dado. PLA-08024 = "no contiene
  // información para el filtro definido" (sin aportes con esos datos).
  async function pedirCertificado(form, mes, anio) {
    const campos = new FormData(form);
    campos.set('periodoLiqSaludMes', String(mes));
    campos.set('periodoLiqSaludAnnio', String(anio));
    try {
      const respuesta = await fetch(form.action, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(campos).toString(),
      });
      let contenido = await respuesta.arrayBuffer();
      if (empiezaCon(contenido, 'PK')) contenido = (await pdfDeZip(contenido)) || contenido;
      if (empiezaCon(contenido, '%PDF-')) return { pdf: contenido };
      return { pdf: null, sinDatos: new TextDecoder('latin1').decode(contenido).includes('PLA-08024') };
    } catch {
      return { pdf: null, sinDatos: false };
    }
  }

  let capturando = false;
  async function capturar(form, enviarNormal) {
    if (capturando) return;
    capturando = true;
    const consulta = {
      cedula: (campo('numeroDocumentoCotizante') || {}).value || datos.cedula,
      mes: Number((campo('periodoLiqSaludMes') || {}).value) || Number(datos.mes),
      anio: Number((campo('periodoLiqSaludAnnio') || {}).value) || Number(datos.anio),
    };
    const selEps = campo('administradoraSalud');
    const epsElegida = selEps && selEps.selectedIndex >= 0 ? selEps.options[selEps.selectedIndex].text.replace(/\s+/g, ' ').trim() : '';
    aviso('descargando el certificado de ACH SOI…', 'info');
    let resultado = await pedirCertificado(form, consulta.mes, consulta.anio);
    // Sin aportes en ese mes: se prueba el mes anterior y el siguiente (el
    // período de salud de la planilla puede no ser el que se pensaba).
    const probados = [mm(consulta.mes, consulta.anio)];
    let otroPeriodo = null;
    if (!resultado.pdf && resultado.sinDatos) {
      for (const paso of [-1, 1]) {
        const vecino = mesVecino(consulta.mes, consulta.anio, paso);
        aviso(`no hay certificado para ${probados[0]}; probando ${mm(vecino.mes, vecino.anio)}…`, 'info');
        probados.push(mm(vecino.mes, vecino.anio));
        const intento = await pedirCertificado(form, vecino.mes, vecino.anio);
        if (intento.pdf) {
          resultado = intento;
          otroPeriodo = vecino;
          break;
        }
      }
    }
    capturando = false;
    if (!resultado.pdf) {
      // No es el certificado (ACH SOI respondió con un mensaje): que se vea,
      // y después de que cargue, qué se consultó.
      recordarIntento(resultado.sinDatos
        ? `ACH SOI no tiene certificado para la cédula ${consulta.cedula}, EPS «${epsElegida || 'sin elegir'}», en ${probados.join(', ')}. Revisa en la planilla que se haya pagado por ACH SOI, con esa cédula y esa EPS, y el período de salud que trae.`
        : 'ACH SOI no entregó un PDF con esos datos; abajo está su respuesta.');
      enviarNormal();
      return;
    }
    const original = mm(consulta.mes, consulta.anio);
    if (otroPeriodo) {
      consulta.mes = otroPeriodo.mes;
      consulta.anio = otroPeriodo.anio;
      elegir(campo('periodoLiqSaludMes'), [String(otroPeriodo.mes)]);
      elegir(campo('periodoLiqSaludAnnio'), [String(otroPeriodo.anio)]);
    }
    const nombre = `certificado-soi-${String(consulta.cedula).replace(/\D/g, '')}-${consulta.anio}-${String(consulta.mes).padStart(2, '0')}.pdf`;
    rehabilitarBotones();
    descargarEnEquipo(resultado.pdf, nombre);
    enviarALaApp(resultado.pdf, consulta, nombre, otroPeriodo ? ` Ojo: para ${original} no había certificado; ACH SOI lo tiene en ${mm(consulta.mes, consulta.anio)} y se subió ese.` : '');
  }

  const esDescarga = (form) => /[?&]descargarSoporte=/.test(form.getAttribute('action') || '');
  const submitNativo = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () {
    if (datos && esDescarga(this)) {
      void capturar(this, () => submitNativo.call(this));
      return;
    }
    return submitNativo.call(this);
  };
  // Por si algún día el botón envía el formulario sin pasar por submit().
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!datos || !(form instanceof HTMLFormElement) || !esDescarga(form)) return;
    e.preventDefault();
    void capturar(form, () => submitNativo.call(form));
  }, true);

  // ---- Arranque -----------------------------------------------------------
  // Página de verificación, menú o formulario aún cargando: se espera a que
  // aparezca el formulario hasta 10 minutos.
  function cuandoHayaFormulario(hacer) {
    if (formularioListo()) {
      hacer();
      return;
    }
    const observador = new MutationObserver(() => {
      if (!formularioListo()) return;
      observador.disconnect();
      hacer();
    });
    observador.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observador.disconnect(), 10 * 60 * 1000);
  }

  (async () => {
    if (!datos) datos = await pedirALaApp();
    const intentoAnterior = datos ? avisoPendiente() : null;
    if (intentoAnterior) {
      const mostrar = () => aviso(intentoAnterior, 'aviso');
      if (document.body) mostrar(); else document.addEventListener('DOMContentLoaded', mostrar);
    }
    cuandoHayaFormulario(() => {
      if (datos) {
        iniciar();
        if (intentoAnterior) aviso(intentoAnterior, 'aviso');
        return;
      }
      aviso(ventanaDeLaApp()
        ? 'el ayudante está activo, pero la app no tiene ninguna consulta pendiente. Vuelve a la cuenta y dale «Abrir ACH SOI» para que se llene solo.'
        : 'el ayudante está activo. Para que llene solo el certificado, ábrelo desde la cuenta en la app con el botón «Abrir ACH SOI».', 'info');
    });
  })();
})();
