import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getDriveAccessToken, getConnectedAccessToken } from '../../server/google-drive.js';
import {
  sendEmail, confirmEmailSent, buildAlertEmailHtml, buildPeticionReminderEmailHtml,
  buildPrincipalOverdueReminderEmailHtml, buildCandidateValidationEmailHtml,
  findCandidateEmails, MANDATORY_CC_EMAIL,
} from '../../server/google-gmail.js';
import { getSweepGate, recordSweepRun } from '../../server/sweep-config.js';
import { canEditModuleRequest, getAccessibleProjectIds } from '../../server/admin-auth.js';
import { toClientErrorMessage } from '../../server/errors.js';
import { logEmailSend } from '../../server/email-log.js';
import { withApiMetrics } from '../../server/metrics.js';

type SqlClient = ReturnType<typeof import('@neondatabase/serverless').neon>;

// Igual que composeStepEmailSubject en api/reports.ts: el asunto real que la
// automatización busca en Gmail es la base configurada en el paso más el
// número de secuencia del informe (con 2 dígitos), cuando aplica.
function composeStepEmailSubject(baseSubject: string, sequenceNumber: number | null): string {
  if (sequenceNumber == null) return baseSubject;
  return `${baseSubject} ${String(sequenceNumber).padStart(2, '0')}`;
}

// Busca el BPIN del proyecto, calcula los días restantes hasta la fecha
// límite vinculada a la alerta (si viene de un paso de flujo con su propia
// fecha límite calculada -- Fase 1 -- usa esa; si no, cae a la fecha única
// del informe), y arma el asunto exacto + remitentes que la automatización
// de Gmail espera para detectar la entrega sola. Sin informe vinculado, no
// hay nada de esto que mostrar.
async function resolveReportContext(sql: SqlClient, reportId: unknown, stepId?: unknown) {
  const empty = {
    bpin: null as string | null, dueDate: null as string | null, daysRemaining: null as number | null,
    expectedSubject: null as string | null, expectedFromEmails: [] as string[],
  };
  const id = Number(reportId);
  if (!Number.isInteger(id) || id <= 0) return empty;

  const [row] = (await sql`
    SELECT p.bpin AS bpin, TO_CHAR(i.fecha, 'YYYY-MM-DD') AS "dueDate",
      TO_CHAR(ipi.fecha_limite, 'YYYY-MM-DD') AS "stepDueDate",
      wp.asunto_correo AS "subjectBase", i.numero_secuencia AS "sequenceNumber"
    FROM informes i
    JOIN proyectos p ON p.proyecto_id = i.proyecto_id
    LEFT JOIN informe_pasos_instancia ipi ON ipi.informe_id = i.informe_id AND ipi.paso_id = ${Number(stepId) || null}
    LEFT JOIN tipo_informe_pasos wp ON wp.paso_id = ${Number(stepId) || null}
    WHERE i.informe_id = ${id}
  `) as any[];
  if (!row) return empty;

  const expectedSubject = row.subjectBase ? composeStepEmailSubject(row.subjectBase, row.sequenceNumber) : null;
  const fromRows = Number(stepId) > 0 ? ((await sql`
    SELECT c.email FROM tipo_informe_paso_contacto tpc
    JOIN contactos c ON c.contacto_id = tpc.contacto_id
    WHERE tpc.paso_id = ${Number(stepId)} AND c.email IS NOT NULL AND c.email <> ''
  `) as any[]) : [];
  const expectedFromEmails = fromRows.map((r: any) => r.email as string);

  const dueDateStr = row.stepDueDate || row.dueDate;
  if (!dueDateStr) return { bpin: row.bpin as string | null, dueDate: null, daysRemaining: null, expectedSubject, expectedFromEmails };
  const due = new Date(`${dueDateStr}T00:00:00Z`);
  const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const daysRemaining = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  return { bpin: row.bpin as string | null, dueDate: dueDateStr as string, daysRemaining, expectedSubject, expectedFromEmails };
}

async function buildAlertEmail(sql: SqlClient, alert: { name: string; projectName?: string; type?: string; schedule?: string; reportId?: unknown; stepId?: unknown }) {
  const context = await resolveReportContext(sql, alert.reportId, alert.stepId);
  return buildAlertEmailHtml({
    alertType: alert.type || 'Seguimiento',
    projectName: alert.projectName || 'Todos los proyectos',
    bpin: context.bpin,
    daysRemaining: context.daysRemaining,
    dueDate: context.dueDate,
    expectedSubject: context.expectedSubject,
    expectedFromEmails: context.expectedFromEmails,
  });
}

async function fetchAlertsByIds(sql: SqlClient, ids: number[]) {
  if (ids.length === 0) return [];

  const alertRows = (await sql`
    SELECT
      a.alerta_id AS id,
      a.proyecto_id AS "projectId",
      p.nombre AS "projectName",
      a.nombre AS name,
      a.frecuencia AS schedule,
      COALESCE(a.hora_texto, '') AS time,
      a.tipo AS type,
      a.activa AS active,
      a.informe_id AS "reportId",
      a.paso_id AS "stepId",
      a.ultimo_disparo AS "lastFiredAt",
      wp.asunto_correo AS "emailSubjectBase",
      i.numero_secuencia AS "sequenceNumber"
    FROM alertas a
    LEFT JOIN proyectos p ON p.proyecto_id = a.proyecto_id
    LEFT JOIN tipo_informe_pasos wp ON wp.paso_id = a.paso_id
    LEFT JOIN informes i ON i.informe_id = a.informe_id
    WHERE a.alerta_id = ANY(${ids})
    ORDER BY a.created_at DESC
  `) as any[];

  const recipientRows = (await sql`
    SELECT alerta_id AS "alertId", contacto_id AS "contactId"
    FROM alerta_contacto
    WHERE alerta_id = ANY(${ids})
  `) as any[];

  const stepIds = alertRows.map((a) => a.stepId).filter((id) => id !== null && id !== undefined);
  const stepContactRows = stepIds.length === 0 ? [] : ((await sql`
    SELECT tpc.paso_id AS "stepId", c.email FROM tipo_informe_paso_contacto tpc
    JOIN contactos c ON c.contacto_id = tpc.contacto_id
    WHERE tpc.paso_id = ANY(${stepIds}) AND c.email IS NOT NULL AND c.email <> ''
  `) as any[]);

  return alertRows.map((alert) => ({
    ...alert,
    recipientIds: recipientRows.filter((r) => r.alertId === alert.id).map((r: any) => String(r.contactId)),
    nextExecution: alert.lastFiredAt ? `Último disparo: ${new Date(alert.lastFiredAt).toLocaleString('es-CO')}` : 'Pendiente primer disparo',
    expectedEmailSubject: alert.emailSubjectBase ? composeStepEmailSubject(alert.emailSubjectBase, alert.sequenceNumber) : null,
    expectedFromEmails: stepContactRows.filter((r: any) => r.stepId === alert.stepId).map((r: any) => r.email),
  }));
}

// El responsable principal del informe (marcado en el paso del flujo, o
// cambiado a mano desde "Responsables") va siempre en copia -- así se
// entera aunque no esté entre los destinatarios directos del paso actual.
async function getPrimaryContactEmail(sql: SqlClient, reportId: unknown): Promise<string | null> {
  const id = Number(reportId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = (await sql`
    SELECT c.email FROM informe_contacto ic
    JOIN contactos c ON c.contacto_id = ic.contacto_id
    WHERE ic.informe_id = ${id} AND ic.es_principal = TRUE AND c.email IS NOT NULL AND c.email <> ''
  `) as any[];
  return row?.email ?? null;
}

async function handleSend(request: VercelRequest, response: VercelResponse, sql: SqlClient) {
  const { alert, recipients } = request.body ?? {};
  const validRecipients = (Array.isArray(recipients) ? recipients : []).filter(
    (recipient: any) => typeof recipient?.email === 'string' && recipient.email.includes('@'),
  );

  if (!alert?.name || validRecipients.length === 0) {
    return response.status(400).json({ data: null, meta: {}, errors: ['La alerta y al menos un destinatario válido son obligatorios.'] });
  }

  const accessToken = await getConnectedAccessToken(sql);
  if (!accessToken) {
    return response.status(503).json({ data: null, meta: {}, errors: ['Conecta una cuenta de Google (Fuentes Drive) para poder enviar correos.'] });
  }

  try {
    const toEmails = validRecipients.map((r: any) => r.email);
    const primaryEmail = alert.reportId ? await getPrimaryContactEmail(sql, alert.reportId) : null;
    const cc = primaryEmail && !toEmails.includes(primaryEmail) ? [primaryEmail] : undefined;

    const html = await buildAlertEmail(sql, alert);
    const subject = `[Seguimiento] ${alert.name}`;
    const reportId = Number(alert.reportId) || null;
    const alertId = /^\d+$/.test(String(alert.id ?? '')) ? Number(alert.id) : null;
    const sentMessage = await sendEmail(accessToken, { to: toEmails, cc, subject, body: html, html: true });
    const confirmed = await confirmEmailSent(accessToken, sentMessage.id);
    await logEmailSend(sql, { to: toEmails, cc, subject, kind: 'manual', reportId, alertId, success: true, gmailMessageId: sentMessage.id, confirmed });

    if (alertId) {
      await sql`UPDATE alertas SET ultimo_disparo = NOW() WHERE alerta_id = ${alertId}`;
    }

    return response.status(200).json({ data: { sent: true, recipientCount: validRecipients.length }, meta: {}, errors: [] });
  } catch (error) {
    console.error('Alert delivery failed', error);
    await logEmailSend(sql, {
      to: Array.isArray(request.body?.recipients) ? request.body.recipients.map((r: any) => r?.email).filter(Boolean) : [],
      subject: `[Seguimiento] ${request.body?.alert?.name ?? ''}`,
      kind: 'manual',
      reportId: Number(request.body?.alert?.reportId) || null,
      success: false,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return response.status(502).json({ data: null, meta: {}, errors: [toClientErrorMessage(error, 'No fue posible enviar el correo.')] });
  }
}

// Mismos umbrales para cualquier fecha límite del sistema (Peticiones,
// pasos de flujo de Informes): 5 días antes = verde, 3 días = amarillo, 2
// días en adelante (incluye vencido) = rojo. El resto de los días no
// dispara nada. "rojo" se reenvía una vez por día mientras siga vigente;
// verde/amarillo se envían una sola vez cada uno (dedup por nivel).
type NivelAlerta = 'verde' | 'amarillo' | 'rojo';
const NIVEL_RANK: Record<NivelAlerta, number> = { verde: 1, amarillo: 2, rojo: 3 };
function levelForDays(days: number): NivelAlerta | null {
  if (days <= 2) return 'rojo';
  if (days === 3) return 'amarillo';
  if (days === 5) return 'verde';
  return null;
}
function shouldSendForLevel(level: NivelAlerta, lastLevel: string | null, lastSentIso: string | null, todayIso: string): boolean {
  const oldRank = lastLevel ? NIVEL_RANK[lastLevel as NivelAlerta] ?? 0 : 0;
  return NIVEL_RANK[level] > oldRank || (level === 'rojo' && lastSentIso !== todayIso);
}
type PeticionNivel = NivelAlerta;

async function sendPeticionReminder(
  sql: SqlClient,
  accessToken: string,
  peticion: {
    id: number;
    radicado: string;
    asunto: string;
    peticionario: string;
    areaConsolida: string;
    fechaPlazoRespuesta: string | null;
    correoPersonaAsignada: string | null;
    observaciones?: string | null;
  },
  level: PeticionNivel,
  daysRemaining: number | null,
): Promise<boolean> {
  // Los responsables (Contactos asignados) reciben el correo principal; el
  // "correo adicional" libre va solo en copia (CC), nunca como único
  // destinatario salvo que no haya ningún responsable asignado.
  const recipientRows = (await sql`
    SELECT c.email FROM peticion_responsables pr
    JOIN contactos c ON c.contacto_id = pr.contacto_id
    WHERE pr.peticion_id = ${peticion.id} AND c.email IS NOT NULL AND c.email <> ''
  `) as any[];
  const toEmails = recipientRows.map((r: any) => r.email as string);
  const hasCc = !!peticion.correoPersonaAsignada && peticion.correoPersonaAsignada.includes('@');

  let finalTo = toEmails;
  let finalCc: string[] | undefined;
  if (toEmails.length > 0) {
    finalCc = hasCc ? [peticion.correoPersonaAsignada as string] : undefined;
  } else if (hasCc) {
    finalTo = [peticion.correoPersonaAsignada as string];
  }
  if (finalTo.length === 0) return false;

  const actionUrl = `${(process.env.APP_URL || 'https://seguimiento-informes.vercel.app').replace(/\/$/, '')}/peticiones`;
  const html = buildPeticionReminderEmailHtml({
    level,
    radicado: peticion.radicado,
    asunto: peticion.asunto,
    peticionario: peticion.peticionario,
    areaConsolida: peticion.areaConsolida,
    daysRemaining,
    fechaPlazoRespuesta: peticion.fechaPlazoRespuesta,
    observaciones: peticion.observaciones,
    actionUrl,
  });
  const subject = `[Peticiones · ${level.toUpperCase()}] ${peticion.radicado} — ${peticion.asunto}`;
  const sentMessage = await sendEmail(accessToken, { to: finalTo, cc: finalCc, subject, body: html, html: true });
  const confirmed = await confirmEmailSent(accessToken, sentMessage.id);
  await logEmailSend(sql, {
    to: finalTo, cc: finalCc, subject, kind: 'peticion_recordatorio', peticionId: peticion.id,
    success: true, gmailMessageId: sentMessage.id, confirmed,
  });
  return true;
}

async function handlePeticionesReminders(sql: SqlClient, accessToken: string): Promise<{ evaluated: number; sent: number }> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const rows = (await sql`
    SELECT peticion_id AS id, radicado, asunto, peticionario, area_consolida AS "areaConsolida",
      correo_persona_asignada AS "correoPersonaAsignada", observaciones,
      TO_CHAR(fecha_plazo_respuesta, 'YYYY-MM-DD') AS "fechaPlazoRespuesta",
      ultimo_recordatorio_nivel AS "ultimoNivel", TO_CHAR(ultimo_recordatorio_en, 'YYYY-MM-DD') AS "ultimoEn"
    FROM peticiones
    WHERE fecha_radicado_respuesta IS NULL AND fecha_plazo_respuesta IS NOT NULL
  `) as any[];

  let sentCount = 0;
  for (const p of rows) {
    const due = new Date(`${p.fechaPlazoRespuesta}T00:00:00Z`);
    const today = new Date(`${todayIso}T00:00:00Z`);
    const days = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    const level = levelForDays(days);
    if (!level) continue;
    if (!shouldSendForLevel(level, p.ultimoNivel, p.ultimoEn, todayIso)) continue;

    try {
      const sent = await sendPeticionReminder(sql, accessToken, p, level, days);
      if (sent) {
        await sql`UPDATE peticiones SET ultimo_recordatorio_nivel = ${level}, ultimo_recordatorio_en = ${todayIso} WHERE peticion_id = ${p.id}`;
        sentCount++;
      }
    } catch (error) {
      console.error('Petición reminder send failed', p.id, error);
      await logEmailSend(sql, {
        to: [], subject: `[Peticiones · ${level.toUpperCase()}] ${p.radicado} — ${p.asunto}`,
        kind: 'peticion_recordatorio', peticionId: p.id,
        success: false, errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { evaluated: rows.length, sent: sentCount };
}

// Para un paso ya vencido (NO_RECIBIDA): antes de molestar otra vez a la
// Principal, busca correos RECIENTES PARECIDOS de los contactos del paso
// (igual que el botón manual "Buscar posibles correos", sin exigir que el
// asunto calce exacto -- si calzara exacto, el otro barrido ya lo habría
// detectado y avanzado el paso solo). Si encuentra alguno que no se haya
// descartado antes, pausa el recordatorio y le pide validación manual a
// MANDATORY_CC_EMAIL; si no encuentra nada, sigue con el recordatorio
// normal pero dirigido SOLO a la Principal (reemplaza el de todos los
// contactos mientras dure el vencimiento). Devuelve true si mandó algún
// correo (para el conteo de "sent" del sweep).
async function handleOverdueStepReminder(
  sql: SqlClient,
  accessToken: string,
  alert: {
    id: number; reportId: number; stepId: number; projectName: string;
    monthName: string | null; year: number | null; stepName: string | null;
    fechaLimite: string | null; esperaValidacionAdmin: boolean; candidatosDescartados: string[] | null;
  },
  todayIso: string,
): Promise<boolean> {
  const stepName = alert.stepName || 'el paso';
  const periodLabel = `${alert.monthName || ''} ${alert.year || ''}`.trim();

  // Ya hay un candidato esperando que se valide manualmente -- no se manda
  // nada nuevo (ni a la Principal ni otro aviso de validación) hasta que se
  // resuelva desde la app.
  if (alert.esperaValidacionAdmin) return false;

  const contactRows = (await sql`
    SELECT c.email FROM tipo_informe_paso_contacto tpc
    JOIN contactos c ON c.contacto_id = tpc.contacto_id
    WHERE tpc.paso_id = ${alert.stepId} AND c.email IS NOT NULL AND c.email <> ''
  `) as any[];
  const contactEmails = contactRows.map((r: any) => r.email as string);

  const discarded = new Set(alert.candidatosDescartados || []);
  let candidates: Array<{ messageId: string; subject: string; from: string; receivedAt: string | null; snippet: string }> = [];
  if (contactEmails.length > 0) {
    try {
      const afterDate = alert.fechaLimite ? new Date(`${alert.fechaLimite}T00:00:00Z`) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const found = await findCandidateEmails(accessToken, contactEmails, afterDate, 8);
      candidates = found.filter((c) => !discarded.has(c.messageId));
    } catch (error) {
      console.error('No fue posible buscar correos parecidos para validar', alert.id, error);
    }
  }

  if (candidates.length > 0) {
    const subject = `[Seguimiento] Valida correos parecidos: ${stepName}`;
    try {
      const html = buildCandidateValidationEmailHtml({ projectName: alert.projectName, periodLabel, stepName, candidates });
      const sentMessage = await sendEmail(accessToken, { to: [MANDATORY_CC_EMAIL], subject, body: html, html: true });
      const confirmed = await confirmEmailSent(accessToken, sentMessage.id);
      await logEmailSend(sql, {
        to: [MANDATORY_CC_EMAIL], subject, kind: 'validacion_candidatos',
        reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
        success: true, gmailMessageId: sentMessage.id, confirmed,
      });
      await sql`
        UPDATE informe_pasos_instancia SET espera_validacion_admin = TRUE, updated_at = NOW()
        WHERE informe_id = ${alert.reportId} AND paso_id = ${alert.stepId}
      `;
      await sql`
        INSERT INTO seguimiento_informe (seguimiento_id, informe_id, estado, fecha_evento, usuario_nombre, comentario)
        VALUES (
          nextval('seguimiento_informe_seguimiento_id_seq'),
          ${alert.reportId}, (SELECT estado FROM informes WHERE informe_id = ${alert.reportId}), NOW(),
          'Sistema (detección automática)',
          ${`Se encontraron ${candidates.length} correo(s) parecido(s) para "${stepName}" -- se pausó el recordatorio y se pidió validación manual.`}
        )
      `;
      return true;
    } catch (error) {
      console.error('No fue posible enviar el correo de validación de candidatos', alert.id, error);
      await logEmailSend(sql, {
        to: [], subject, kind: 'validacion_candidatos',
        reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
        success: false, errorMessage: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  // La persona a cargo asignada a este informe (informe_contacto.es_
  // principal) reemplaza al Principal configurado en Listas Maestras para
  // este recordatorio -- si no se asignó ninguna, se usa el Principal del
  // paso como hasta ahora.
  const [reportPrincipal] = (await sql`
    SELECT c.nombre AS name, c.email FROM informe_contacto ic
    JOIN contactos c ON c.contacto_id = ic.contacto_id
    WHERE ic.informe_id = ${alert.reportId} AND ic.es_principal = TRUE AND c.email IS NOT NULL AND c.email <> ''
  `) as any[];
  let principal = reportPrincipal;
  if (!principal) {
    const principalRows = (await sql`
      SELECT c.nombre AS name, c.email FROM tipo_informe_paso_contacto tpc
      JOIN contactos c ON c.contacto_id = tpc.contacto_id
      WHERE tpc.paso_id = ${alert.stepId} AND tpc.es_principal = TRUE
    `) as any[];
    principal = principalRows[0];
  }
  if (!principal?.email) return false;

  const subject = `[Seguimiento] Sigue sin recibirse: ${stepName}`;
  try {
    const html = buildPrincipalOverdueReminderEmailHtml({
      projectName: alert.projectName, periodLabel, stepName, principalName: principal.name, dueDate: alert.fechaLimite,
    });
    const sentMessage = await sendEmail(accessToken, { to: [principal.email], subject, body: html, html: true });
    const confirmed = await confirmEmailSent(accessToken, sentMessage.id);
    await logEmailSend(sql, {
      to: [principal.email], subject, kind: 'recordatorio_principal_vencido',
      reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
      success: true, gmailMessageId: sentMessage.id, confirmed,
    });
    await sql`UPDATE alertas SET ultimo_disparo = NOW() WHERE alerta_id = ${alert.id}`;
    await sql`
      UPDATE informe_pasos_instancia SET ultimo_recordatorio_en = ${todayIso}
      WHERE informe_id = ${alert.reportId} AND paso_id = ${alert.stepId}
    `;
    return true;
  } catch (error) {
    console.error('Recordatorio vencido a la Principal falló', alert.id, error);
    await logEmailSend(sql, {
      to: [], subject, kind: 'recordatorio_principal_vencido',
      reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
      success: false, errorMessage: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

// Alertas ligadas a un paso de flujo de Informes (informe_id + paso_id):
// ahora usan la misma escalada verde(5)/amarillo(3)/rojo(2+) que Peticiones
// en vez de "una vez al día sin importar la urgencia", apoyándose en la
// fecha límite propia de la etapa (Fase 1). Los pasos sin fecha límite
// configurada conservan el comportamiento anterior (una vez al día) como
// respaldo, para no dejar de avisar por falta de configuración.
async function handleInformeStepReminders(sql: SqlClient, accessToken: string): Promise<{ evaluated: number; sent: number }> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const rows = (await sql`
    SELECT a.alerta_id AS id, a.nombre AS name, a.tipo AS type, a.frecuencia AS schedule,
           a.informe_id AS "reportId", a.paso_id AS "stepId",
           COALESCE(p.nombre, 'Todos los proyectos') AS "projectName",
           i.mes_nombre AS "monthName", i.anio AS "year",
           wp.nombre AS "stepName",
           TO_CHAR(ipi.fecha_inicio, 'YYYY-MM-DD') AS "fechaInicio",
           TO_CHAR(ipi.fecha_limite, 'YYYY-MM-DD') AS "fechaLimite",
           TO_CHAR(ipi.ultimo_recordatorio_en, 'YYYY-MM-DD') AS "ultimoEn",
           ipi.espera_validacion_admin AS "esperaValidacionAdmin",
           ipi.candidatos_descartados AS "candidatosDescartados"
    FROM alertas a
    LEFT JOIN proyectos p ON p.proyecto_id = a.proyecto_id
    LEFT JOIN informes i ON i.informe_id = a.informe_id
    LEFT JOIN tipo_informe_pasos wp ON wp.paso_id = a.paso_id
    LEFT JOIN informe_pasos_instancia ipi ON ipi.informe_id = a.informe_id AND ipi.paso_id = a.paso_id
    WHERE a.activa = TRUE AND a.informe_id IS NOT NULL AND a.paso_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM proyecto_modificatorios m
        WHERE m.proyecto_id = a.proyecto_id AND m.tipo = 'Suspensión'
          AND m.fecha_inicial <= CURRENT_DATE
          AND (m.fecha_final IS NULL OR m.fecha_final >= CURRENT_DATE)
      )
  `) as any[];

  let sentCount = 0;
  for (const alert of rows) {
    const days = alert.fechaLimite
      ? Math.round((new Date(`${alert.fechaLimite}T00:00:00Z`).getTime() - new Date(`${todayIso}T00:00:00Z`).getTime()) / (1000 * 60 * 60 * 24))
      : null;
    const isOverdue = days !== null && days < 0;

    // Etapa vencida y todavía sin entrega: el estado pasa a NO_RECIBIDA
    // (motor de estados) independientemente de si toca reenviar el correo
    // hoy o no -- así el dashboard de "procesos en riesgo" refleja la
    // realidad aunque hoy ya se haya avisado.
    if (isOverdue) {
      await sql`
        UPDATE informe_pasos_instancia SET estado_etapa = 'NO_RECIBIDA', updated_at = NOW()
        WHERE informe_id = ${alert.reportId} AND paso_id = ${alert.stepId} AND estado_etapa IN ('PENDIENTE', 'ALERTA_GENERADA')
      `;
    }

    // Recordatorio diario mientras el paso esté dentro de su rango
    // configurado: respeta la fecha de inicio (no avisa antes de que
    // empiece el paso; sin fecha de inicio configurada no hay límite
    // inferior), pero NO tiene límite superior -- sigue avisando todos los
    // días aunque ya esté vencido, para no perder de vista un
    // incumplimiento real. Como máximo un correo por día (ultimoEn).
    if (alert.fechaInicio && todayIso < alert.fechaInicio) continue;
    if (alert.ultimoEn === todayIso) continue;

    // Paso vencido (NO_RECIBIDA): el recordatorio a TODOS los contactos se
    // reemplaza por este flujo, que primero revisa si hay correos parecidos
    // antes de molestar a la Principal otra vez -- ver handleOverdueStepReminder.
    if (isOverdue) {
      try {
        const sentOne = await handleOverdueStepReminder(sql, accessToken, alert, todayIso);
        if (sentOne) sentCount++;
      } catch (error) {
        console.error('Overdue step reminder failed', alert.id, error);
      }
      continue;
    }

    const recipientRows = (await sql`
      SELECT c.email FROM alerta_contacto ac
      JOIN contactos c ON c.contacto_id = ac.contacto_id
      WHERE ac.alerta_id = ${alert.id} AND c.email IS NOT NULL AND c.email <> ''
    `) as any[];
    if (recipientRows.length === 0) continue;

    try {
      const toEmails = recipientRows.map((r: any) => r.email);
      const primaryEmail = await getPrimaryContactEmail(sql, alert.reportId);
      const cc = primaryEmail && !toEmails.includes(primaryEmail) ? [primaryEmail] : undefined;

      const html = await buildAlertEmail(sql, alert);
      const subject = `[Seguimiento] ${alert.name}`;
      const sentMessage = await sendEmail(accessToken, { to: toEmails, cc, subject, body: html, html: true });
      const confirmed = await confirmEmailSent(accessToken, sentMessage.id);
      await logEmailSend(sql, {
        to: toEmails, cc, subject, kind: 'recordatorio_paso',
        reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
        success: true, gmailMessageId: sentMessage.id, confirmed,
      });
      await sql`UPDATE alertas SET ultimo_disparo = NOW() WHERE alerta_id = ${alert.id}`;
      await sql`
        UPDATE informe_pasos_instancia SET ultimo_recordatorio_en = ${todayIso}
        WHERE informe_id = ${alert.reportId} AND paso_id = ${alert.stepId}
      `;
      sentCount++;
    } catch (error) {
      console.error('Informe step reminder failed', alert.id, error);
      await logEmailSend(sql, {
        to: [], subject: `[Seguimiento] ${alert.name}`, kind: 'recordatorio_paso',
        reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
        success: false, errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { evaluated: rows.length, sent: sentCount };
}

async function handleCronSweep(sql: SqlClient): Promise<{ evaluated: number; sent: number; skipped?: string }> {
  const accessToken = await getConnectedAccessToken(sql);
  if (!accessToken) {
    return { evaluated: 0, sent: 0, skipped: 'no-connected-google-account' };
  }

  // Las alertas ligadas a un paso de flujo (informe_id + paso_id) se
  // manejan aparte con escalada por urgencia -- ver handleInformeStepReminders.
  const dueAlerts = (await sql`
    SELECT a.alerta_id AS id, a.nombre AS name, a.frecuencia AS schedule, a.tipo AS type,
           a.informe_id AS "reportId",
           COALESCE(p.nombre, 'Todos los proyectos') AS "projectName"
    FROM alertas a
    LEFT JOIN proyectos p ON p.proyecto_id = a.proyecto_id
    WHERE a.activa = TRUE AND a.informe_id IS NULL
      AND (a.ultimo_disparo IS NULL OR a.ultimo_disparo < NOW() - INTERVAL '1 day')
      AND NOT EXISTS (
        SELECT 1 FROM proyecto_modificatorios m
        WHERE m.proyecto_id = a.proyecto_id AND m.tipo = 'Suspensión'
          AND m.fecha_inicial <= CURRENT_DATE
          AND (m.fecha_final IS NULL OR m.fecha_final >= CURRENT_DATE)
      )
  `) as any[];

  let sentCount = 0;
  for (const alert of dueAlerts) {
    const recipientRows = (await sql`
      SELECT c.email FROM alerta_contacto ac
      JOIN contactos c ON c.contacto_id = ac.contacto_id
      WHERE ac.alerta_id = ${alert.id} AND c.email IS NOT NULL AND c.email <> ''
    `) as any[];
    if (recipientRows.length === 0) continue;

    try {
      const html = await buildAlertEmail(sql, alert);
      const toEmails = recipientRows.map((r: any) => r.email);
      const subject = `[Seguimiento] ${alert.name}`;
      const sentMessage = await sendEmail(accessToken, { to: toEmails, subject, body: html, html: true });
      const confirmed = await confirmEmailSent(accessToken, sentMessage.id);
      await logEmailSend(sql, {
        to: toEmails, subject, kind: 'recordatorio_general',
        reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
        success: true, gmailMessageId: sentMessage.id, confirmed,
      });
      await sql`UPDATE alertas SET ultimo_disparo = NOW() WHERE alerta_id = ${alert.id}`;
      sentCount++;
    } catch (error) {
      console.error('Cron alert send failed', alert.id, error);
      await logEmailSend(sql, {
        to: [], subject: `[Seguimiento] ${alert.name}`, kind: 'recordatorio_general',
        reportId: Number(alert.reportId) || null, alertId: Number(alert.id) || null,
        success: false, errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const stepRemindersResult = await handleInformeStepReminders(sql, accessToken);
  const peticionesResult = await handlePeticionesReminders(sql, accessToken);

  return {
    evaluated: dueAlerts.length + stepRemindersResult.evaluated + peticionesResult.evaluated,
    sent: sentCount + stepRemindersResult.sent + peticionesResult.sent,
  };
}

async function handler(request: VercelRequest, response: VercelResponse) {
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method || '')) {
    return response.status(405).json({ data: null, meta: {}, errors: ['Método no permitido.'] });
  }

  try {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl?.trim()) {
      return response.status(503).json({ data: null, meta: {}, errors: ['DATABASE_URL no está configurada en Vercel.'] });
    }
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(databaseUrl);

    const cronSecret = process.env.CRON_SECRET;
    const isCronRequest = request.method === 'GET' && !!cronSecret && request.headers.authorization === `Bearer ${cronSecret}`;
    if (isCronRequest) {
      const force = request.query.force === 'true' || request.query.force === '1';
      const gate = await getSweepGate(sql, 'recordatorios_alertas', force);
      if (!gate.run) {
        return response.status(200).json({ data: { skipped: true, reason: gate.reason }, meta: {}, errors: [] });
      }
      try {
        const result = await handleCronSweep(sql);
        await recordSweepRun(sql, 'recordatorios_alertas', true, result);
        return response.status(200).json({ data: result, meta: {}, errors: [] });
      } catch (error) {
        await recordSweepRun(sql, 'recordatorios_alertas', false, { error: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    }

    if (request.method === 'GET') {
      const alertsProjectId = request.query.projectId ? Number(request.query.projectId) : null;
      // getAccessibleProjectIds devuelve [] solo cuando no hay sesión válida
      // (igual que en /api/reports) -- antes, sin projectId, cualquiera sin
      // login recibía TODAS las alertas de todos los proyectos.
      const accessibleIds = await getAccessibleProjectIds(request, sql);
      if (accessibleIds !== 'all' && accessibleIds.length === 0) {
        return response.status(401).json({ data: null, meta: {}, errors: ['Debes iniciar sesión para ver las alertas.'] });
      }
      if (alertsProjectId !== null && accessibleIds !== 'all' && !accessibleIds.includes(alertsProjectId)) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes acceso a ese proyecto.'] });
      }
      const idRows = (await sql`
        SELECT alerta_id AS id FROM alertas
        WHERE (${alertsProjectId === null} OR proyecto_id = ${alertsProjectId} OR proyecto_id IS NULL)
          AND (${accessibleIds === 'all'} OR proyecto_id = ANY(${accessibleIds === 'all' ? [] : accessibleIds}) OR proyecto_id IS NULL)
      `) as any[];
      const alerts = await fetchAlertsByIds(sql, idRows.map((r) => r.id));
      return response.status(200).json({ data: alerts, meta: { total: alerts.length }, errors: [] });
    }

    if (request.method === 'DELETE') {
      // Antes faltaba por completo -- cualquiera sin sesión podía borrar
      // cualquier alerta.
      if (!(await canEditModuleRequest(request, sql, 'alerts'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Alertas.'] });
      }
      const alertId = Number(request.query.alertId);
      if (!Number.isInteger(alertId) || alertId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la alerta es obligatorio.'] });
      }
      await sql`DELETE FROM alerta_contacto WHERE alerta_id = ${alertId}`;
      await sql`DELETE FROM alerta_dia WHERE alerta_id = ${alertId}`;
      const deleted = await sql`DELETE FROM alertas WHERE alerta_id = ${alertId} RETURNING alerta_id AS id`;
      if (!deleted[0]) return response.status(404).json({ data: null, meta: {}, errors: ['Alerta no encontrada.'] });
      return response.status(200).json({ data: deleted[0], meta: {}, errors: [] });
    }

    if (request.method === 'PATCH') {
      // Antes faltaba por completo -- cualquiera sin sesión podía editar
      // cualquier alerta (incluidos sus destinatarios).
      if (!(await canEditModuleRequest(request, sql, 'alerts'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Alertas.'] });
      }
      const body = request.body ?? {};
      const alertId = Number(body.alertId);
      if (!Number.isInteger(alertId) || alertId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['Falta alertId.'] });
      }

      const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
      const current = await fetchAlertsByIds(sql, [alertId]);
      if (!current[0]) return response.status(404).json({ data: null, meta: {}, errors: ['Alerta no encontrada.'] });

      const nextName = has('name') ? body.name : current[0].name;
      const nextSchedule = has('schedule') ? body.schedule : current[0].schedule;
      const nextTime = has('time') ? body.time : current[0].time;
      const nextType = has('type') ? body.type : current[0].type;
      const nextProjectId = has('projectId') ? (body.projectId || null) : current[0].projectId;
      const nextActive = has('active') ? Boolean(body.active) : current[0].active;

      await sql`
        UPDATE alertas
        SET nombre = ${nextName}, frecuencia = ${nextSchedule}, hora_texto = ${nextTime},
            tipo = ${nextType}, proyecto_id = ${nextProjectId}, activa = ${nextActive}, updated_at = NOW()
        WHERE alerta_id = ${alertId}
      `;

      if (has('recipientIds') && Array.isArray(body.recipientIds)) {
        await sql`DELETE FROM alerta_contacto WHERE alerta_id = ${alertId}`;
        for (const contactId of body.recipientIds) {
          await sql`INSERT INTO alerta_contacto (alerta_id, contacto_id) VALUES (${alertId}, ${contactId})`;
        }
      }

      // El asunto base vive en el paso del tipo de informe (compartido por
      // todos los informes que usan ese paso), no en la alerta misma.
      if (has('emailSubjectBase') && current[0].stepId) {
        await sql`UPDATE tipo_informe_pasos SET asunto_correo = ${String(body.emailSubjectBase ?? '').trim()} WHERE paso_id = ${current[0].stepId}`;
      }

      const [alert] = await fetchAlertsByIds(sql, [alertId]);
      return response.status(200).json({ data: alert, meta: {}, errors: [] });
    }

    // POST
    if (request.body?.action === 'send') {
      // Antes faltaba por completo -- cualquiera sin sesión podía hacer que
      // la cuenta de Google conectada enviara un correo a quien quisiera.
      if (!(await canEditModuleRequest(request, sql, 'alerts'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Alertas.'] });
      }
      return handleSend(request, response, sql);
    }

    if (request.body?.action === 'sendPeticionReminder') {
      if (!(await canEditModuleRequest(request, sql, 'peticiones'))) {
        return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Peticiones.'] });
      }
      const peticionId = Number(request.body?.peticionId);
      if (!Number.isInteger(peticionId) || peticionId <= 0) {
        return response.status(400).json({ data: null, meta: {}, errors: ['El id de la petición es obligatorio.'] });
      }
      const [p] = (await sql`
        SELECT peticion_id AS id, radicado, asunto, peticionario, area_consolida AS "areaConsolida",
          correo_persona_asignada AS "correoPersonaAsignada", observaciones,
          TO_CHAR(fecha_plazo_respuesta, 'YYYY-MM-DD') AS "fechaPlazoRespuesta"
        FROM peticiones WHERE peticion_id = ${peticionId}
      `) as any[];
      if (!p) return response.status(404).json({ data: null, meta: {}, errors: ['Petición no encontrada.'] });

      const accessToken = await getConnectedAccessToken(sql);
      if (!accessToken) {
        return response.status(503).json({ data: null, meta: {}, errors: ['Conecta una cuenta de Google (Fuentes Drive) para poder enviar correos.'] });
      }

      let daysRemaining: number | null = null;
      let level: 'verde' | 'amarillo' | 'rojo' = 'amarillo';
      if (p.fechaPlazoRespuesta) {
        const due = new Date(`${p.fechaPlazoRespuesta}T00:00:00Z`);
        const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
        daysRemaining = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        level = daysRemaining <= 2 ? 'rojo' : daysRemaining <= 4 ? 'amarillo' : 'verde';
      }

      try {
        const sent = await sendPeticionReminder(sql, accessToken, p, level, daysRemaining);
        if (!sent) {
          return response.status(400).json({ data: null, meta: {}, errors: ['Esta petición no tiene responsables ni correo asignado con un email válido.'] });
        }
        const todayIso = new Date().toISOString().slice(0, 10);
        await sql`UPDATE peticiones SET ultimo_recordatorio_nivel = ${level}, ultimo_recordatorio_en = ${todayIso} WHERE peticion_id = ${peticionId}`;
        return response.status(200).json({ data: { sent: true, level }, meta: {}, errors: [] });
      } catch (error) {
        return response.status(502).json({ data: null, meta: {}, errors: [toClientErrorMessage(error, 'No fue posible enviar el recordatorio.')] });
      }
    }

    // Fallback POST (crear alerta): antes faltaba por completo -- cualquiera
    // sin sesión podía crear alertas con destinatarios arbitrarios.
    if (!(await canEditModuleRequest(request, sql, 'alerts'))) {
      return response.status(403).json({ data: null, meta: {}, errors: ['No tienes permiso de edición en Alertas.'] });
    }
    const { projectId, name, schedule, time, type, recipientIds } = request.body ?? {};
    if (!name || !Array.isArray(recipientIds) || recipientIds.length === 0) {
      return response.status(400).json({ data: null, meta: {}, errors: ['Nombre y al menos un destinatario son obligatorios.'] });
    }

    const inserted = await sql`
      INSERT INTO alertas (alerta_id, proyecto_id, nombre, frecuencia, hora_texto, tipo, activa, created_at, updated_at)
      VALUES (
        nextval('alertas_alerta_id_seq'),
        ${projectId || null}, ${name}, ${schedule || ''}, ${time || ''}, ${type || 'Seguimiento'}, TRUE, NOW(), NOW()
      )
      RETURNING alerta_id AS id
    `;
    const alertId = inserted[0].id;

    for (const contactId of recipientIds) {
      await sql`INSERT INTO alerta_contacto (alerta_id, contacto_id) VALUES (${alertId}, ${contactId})`;
    }

    const [alert] = await fetchAlertsByIds(sql, [alertId]);
    return response.status(201).json({ data: alert, meta: {}, errors: [] });
  } catch (error) {
    console.error('Alerts query failed', error);
    return response.status(503).json({ data: null, meta: {}, errors: ['No fue posible consultar o guardar las alertas.'] });
  }
}

export default withApiMetrics('alerts', handler);
