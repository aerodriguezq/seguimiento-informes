# Reglas de negocio

## RB-001 Tipos por proyecto

Un proyecto puede tener varios tipos de informe aplicables y un tipo puede aplicar a varios proyectos.

## RB-002 Proyecto sin tipos

La interfaz actual indica que, si no se marca ningún tipo, “Nuevo Informe” mostrará todos los tipos disponibles. Esta regla debe confirmarse con negocio antes de consolidarla.

## RB-003 Contactos

Un informe puede tener múltiples contactos asignados. Debe definirse cuál, si alguno, es el responsable principal.

## RB-004 Alertas

Una regla puede ser activa o inactiva. Una alerta puede programarse para varios días y tener varios destinatarios.

## RB-005 Estados

Estados identificados:

1. Pendientes Evidencias
2. Informe en Elaboración
3. Entregado a Of. Proyectos
4. Enviado

Las transiciones y permisos deben definirse explícitamente.

## RB-006 Semáforo

Propuesta UX:

- Verde: cumplido/enviado.
- Amarillo: próximo a vencer.
- Rojo: vencido.
- Gris: no aplica/inactivo.

El color debe acompañarse de texto/ícono.

## RB-007 Período

Mes y año deben ser campos estructurados. Evitar depender de texto libre como `Septiembre` para lógica del sistema.

## RB-008 Datos inconsistentes

Si fecha, mes, año o texto de mes no coinciden, el sistema debe marcar la inconsistencia para revisión y no sobrescribir silenciosamente el dato original.

## RB-009 IBC de la planilla del contratista

En cada cuenta de cobro, el IBC pagado en la planilla de seguridad social se compara con el que exige el contrato de prestación de servicios: base mínima del 40% de los honorarios mensuales sin IVA, nunca menor a 1 SMMLV ni mayor a 25 SMMLV, proporcional a los días cuando el contrato empieza o termina dentro del mes del período de cotización (Ley 2277 de 2022, art. 89). Si el IBC pagado es menor (más de $1.000 de diferencia), la planilla queda para corregir; si es igual o mayor, está bien, porque es una base mínima y el contratista puede cotizar por otros ingresos. Los SMMLV por año están en `server/contratacion-ibc.ts`; el de 2027 es provisional hasta que salga el decreto.

## RB-010 Semáforo de trámites de Contratación

Cada trámite abierto muestra los días hábiles que lleva: hasta 1 verde, 2 amarillo, 3 o más rojo. El día de inicio no cuenta. No cuentan sábados, domingos ni festivos de Colombia, que se calculan para cualquier año (Ley 51 de 1983) en `src/components/contratacion/semaforo.ts`; solo hay que cambiarlos si una ley cambia los festivos.

| Trámite | Empieza | Se detiene |
|---|---|---|
| Documentos completos | Solicitud de documentos | "Documentos completos" en Sí |
| Contrato en jurídica | Solicitud a jurídica | Recepción del contrato |
| Afiliación a la ARL | Recepción del contrato | ARL marcada en el checklist |
| Subsanación | Fecha de la observación | Se registra la subsanación |
| Cuenta devuelta | Fecha de devolución | Se recibe corregida |

Si falta la fecha de inicio dice "Sin fecha", en gris. Cuando Positiva devuelve una afiliación, quien afilia escribe el motivo en la sección ARL y queda como observación por subsanar. Confirmar la afiliación no cierra esa observación: solo la cierra registrar la subsanación.

## RB-011 Datos de la persona para la ARL

Los datos que pide la plantilla de Positiva se llenan en la ficha de Personal y se guardan una sola vez, con la persona. La pestaña "Datos ARL" tiene tipo de documento, fecha de nacimiento, sexo, correo, dirección, municipio de residencia, fondo de pensiones y actividad económica propia; documento, nombres, celular, EPS, municipio, honorarios y fechas del contrato siguen en las otras pestañas. La sección ARL muestra lo que falta y abre esa ficha; ahí solo se define el código de ocupación, que es por cargo.

Quien tiene permiso de editar en ARL y no en Contratación puede llenar "Datos ARL", pero no el resto de la ficha. La actividad económica propia solo se llena si es distinta a la de la empresa contratante.
