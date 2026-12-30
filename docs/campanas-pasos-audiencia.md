# Campañas: pasos claros, audiencia en tabla y qué pasa al aprobar (Plan 6, PR-D1)

## Problema (prueba del 1 oct, `Pruebas_de_app.docx`, pág. 10)

Punto 28: la campaña manual necesitaba una revisión completa y una pantalla más clara. En `BulkCampaignWorkspace` (activa en producción con `BULK_CAMPAIGNS_ENABLED`):
- los pasos eran texto («1. Audiencia 2. Correos 3. Revisión»), sin decir cuál estaba hecho ni permitir volver;
- la audiencia era una lista de casillas, sin columnas: nombre, empresa, cargo y estado iban en una sola línea;
- la revisión resumía la aprobación en una frase gris al pie;
- el conteo decía «1 resultados».

## Qué cambia

- **Pasos** (`CampaignSteps`):
  - cada paso dice si está hecho, es el actual o falta, también para lectores de pantalla;
  - el actual lleva `aria-current="step"`;
  - un paso hecho se puede abrir de nuevo («Volver a Audiencia») mientras la campaña no esté aprobada ni pausada, ni en edición de pendientes.
- **Audiencia en tabla** (`CampaignAudienceTable`):
  - columnas: persona y correo, empresa y cargo, estado;
  - una persona que no se puede contactar sigue a la vista, con el motivo en ámbar, sin casilla activa;
  - los encabezados llevan `scope="col"`;
  - el conteo dice «1 resultado · 1 seleccionado (máximo 100) · 2 no disponibles en esta página»;
  - en pantallas angostas la tabla se desplaza dentro de su recuadro, no la página.
- **Revisión:**
  - un resumen: destinatarios, correos por persona y correos en total;
  - una caja «Qué pasa al aprobar» con los pasos en simple: nada sale antes, se aprueba de una vez, cómo salen los primeros correos (solos o desde la página, según la automatización), los seguimientos se detienen si la persona responde y la campaña se puede pausar.

## Pruebas

- **`src/lib/bulk-campaigns.test.ts`:** el estado de cada persona en una línea; el bloqueo gana sobre los motivos.
- **`scripts/bulk-campaign-browser.test.mjs`:** la campaña manual de punta a punta en Chromium, en claro y oscuro:
  - audiencia con IA y con filtros;
  - perfiles guardados;
  - secuencia con IA;
  - edición individual;
  - rechazo, aprobación y edición de pendientes;
  - historial;
  - sin desborde de 320 a 1440 px;
  - foco con teclado.

  Ahora verifica también la tabla, el paso hecho que se puede reabrir y la caja «Qué pasa al aprobar». Con `PLAYWRIGHT_MODULE` y `PLAYWRIGHT_EXECUTABLE` corre fuera del equipo del mantenedor; con `CAMPAIGN_SCREENSHOT_DIR` deja capturas de la audiencia, los correos y la revisión.

## Cuándo sale lo automático (30 de diciembre de 2026)

En diciembre salieron seguimientos automáticos en sábado, domingo, feriado y de noche. Ahora lo que sale solo, primeros correos incluidos, sale **en días hábiles de Chile, de 8:00 a 20:00** (`src/lib/send-calendar.ts`).

**Las campañas recién aprobadas van primero** (`campaignsToWorkOn`, `src/lib/server/bulk-campaign-worker.ts`). El envío automático mira 20 campañas cada cinco minutos, por turno, y una campaña terminada sigue en la fila. Con 433 en la fila, lo recién aprobado esperaba una mediana de 101 minutos (14 en noviembre), y lo aprobado después de las 18:00 podía quedar para el día siguiente. Ahora las aprobadas en los últimos cinco días que nunca se intentaron ocupan hasta 15 de los 20 lugares. Los otros cinco siguen el turno, para no frenar los seguimientos.

- Lo que toca fuera de ese horario espera al siguiente día hábil. No se marca como error ni se salta.
- La pantalla de la campaña dice «Programado» con la fecha en que saldrá, y al aprobar dice cuándo sale el primero.
- Los feriados se calculan por regla, con Viernes Santo y los que se corren al lunes. Un feriado que se decrete después hay que agregarlo en `chileHolidays`.
- «Enviar correos disponibles» no espera: la persona eligió ese momento.

## Medir aperturas (30 de diciembre de 2026)

El interruptor «Medir aperturas de los correos» (Administración › Empresa) ahora cubre también las campañas y los seguimientos automáticos, no solo los correos escritos uno a uno. Está apagado por defecto y lo cambia un administrador.

- Agrega solo la imagen invisible (`campaignOpenTracking`, `src/lib/server/open-tracking.ts`). No reescribe enlaces.
- Un seguimiento que va como respuesta dentro de la conversación no se mide.
- Se guarda la primera apertura de cada correo en `contacted_leads.opened_at` y en `email_events`. Se ve en Contactados, en «Actividad del correo».
- La copia en «Enviados» lleva la misma imagen. El primer día, 10 de 14 aperturas eran de quien envió recorriendo esa carpeta. Por eso no cuentan (`src/lib/server/email-tracking-events.ts`):
  - lo que carga antes de un minuto desde el envío: es un filtro;
  - los correos de un mismo remitente a empresas distintas que cargan con menos de 20 segundos entre sí: es quien envió. Quedan como `sender_opened` y la apertura real posterior sí se registra.
- Sigue siendo una señal aproximada: Outlook suele bloquear imágenes, y si quien envió abre un solo correo suyo, cuenta como apertura.
