# Guía de despliegue y pruebas

## Variables de entorno imprescindibles

### Firebase (cliente)
Configura las credenciales públicas que usa el SDK web:

- `NEXT_PUBLIC_FIREBASE_API_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
- `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
- `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
- `NEXT_PUBLIC_FIREBASE_APP_ID`
- `NEXT_PUBLIC_RECAPTCHA_V3_KEY` (opcional si se activa App Check)

### Firebase Admin
Para las funciones que consumen Firestore en el backend asegúrate de exportar una cuenta de servicio y apunta `GOOGLE_APPLICATION_CREDENTIALS` al archivo JSON correspondiente. Cuando ejecutes pruebas o desarrollo local con el emulador, define `FIRESTORE_EMULATOR_HOST="127.0.0.1:8080"`.

### Integraciones adicionales
- `APOLLO_API_KEY` (server-only y exclusivamente en `backend-antonia`; nunca en Next ni en variables `NEXT_PUBLIC_*`)
- `CANONICAL_APP_URL` (URL publica HTTPS del BFF para callbacks opacos de Apollo)
- `ENRICHMENT_SERVICE_SECRET` (mismo valor en Next y el gateway de leads)
- `ANTONIA_LEAD_SEARCH_URL`, `ENRICHMENT_SERVICE_URL`, `APOLLO_ORGANIZATION_ENRICHMENT_URL` y `APOLLO_USAGE_SERVICE_URL` (endpoints HTTPS del gateway)
- `APOLLO_SHARED_ACCOUNT_ID` (opcional pero recomendado: Apollo team/account ID que fija el saldo compartido mostrado en el dashboard; no es un secreto)
- `APOLLO_ORGANIZATION_CONTEXT_TTL_DAYS` (opcional, 30 por defecto; reutiliza perfiles empresariales tenant-scoped sin repetir cargos)
- `QUOTA_FALLBACK_SECRET`
- Native web research: `SERPER_API_KEY` (Secret Manager, runtime-only), `SERPER_TIMEOUT_MS`, `SERPER_MAX_RETRIES`, `SERPER_RETRY_DELAY_MS`
- `LEAD_RESEARCH_WORKER_SECRET` (secreto dedicado entre `nativeResearchTick` y el bridge interno `/api/cron/native-research`)
- `FIREBASE_SCHEDULER_SECRET` (secreto dedicado entre Firebase Scheduled Functions y los bridges internos de campanas, reconciliacion, replies, privacidad y rollups; configurar el mismo valor en Functions y el runtime Next de destino)
- `ANTONIA_MANUAL_TICK_SECRET` y `NATIVE_RESEARCH_MANUAL_TICK_SECRET` (secretos distintos, solo para triggers manuales IAM-private)
- `NEXT_PUBLIC_AZURE_AD_CLIENT_ID`, `NEXT_PUBLIC_AZURE_AD_TENANT_ID`, `NEXT_PUBLIC_AZURE_AD_REDIRECT_URI`
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_BASE_URL`
- `NEXT_PUBLIC_SEARCH_POLL_INTERVAL_MS`, `NEXT_PUBLIC_SEARCH_MAX_POLL_MINUTES`, `NEXT_PUBLIC_SEARCH_PAGE_SIZE`
- `INTERNAL_API_SECRET` (protege llamadas server-to-server con `x-user-id`; usar el mismo valor en Next y Firebase Functions)
- `UNSUBSCRIBE_TOKEN_SECRET` (secreto server-only dedicado y obligatorio para firmar/cifrar bajas)
- `CRON_SECRET` (solo para compatibilidad legacy de ANTON.IA y el cron de SUPL.IA; no autoriza bridges propietarios de Firebase)
- `DEBUG_API_ENABLED=false` (mantener las rutas debug desactivadas en producción)

Consulta `.env.example` para un inventario completo con valores de referencia.

`UNSUBSCRIBE_TOKEN_SECRET` debe ser aleatorio, largo y estable. El runtime puede usar `SUPABASE_SERVICE_ROLE_KEY` y después `INTERNAL_API_SECRET` como fallback seguro y falla cerrado si no existe ninguno, pero ese fallback es solo de contingencia/rotación: producción debe configurar el secreto dedicado.

## Gate de rollout: Research Messaging V1

Las siguientes migraciones son un gate previo al código y deben aplicarse en este orden léxico exacto:

1. `supabase/migrations/20260813093000_research_messaging_v1.sql`
2. `supabase/migrations/20260813100000_atomic_daily_quota.sql`
3. `supabase/migrations/20260813103000_atomic_lead_research_request_claim.sql`
4. `supabase/migrations/20260813110000_remove_legacy_negative_reply_suppressions.sql`
5. `supabase/migrations/20260813113000_inbound_reply_idempotency_privacy.sql`
6. `supabase/migrations/20260813120000_idempotent_enrichment_quota_operations.sql`

Este inventario refleja los archivos presentes en el repositorio; no afirma que las migraciones hayan sido ejecutadas ni que se haya realizado un despliegue.

1. Mantener deshabilitados todos los cron jobs y aplicar en staging las seis migraciones, sin saltos ni reordenamientos, siguiendo la lista anterior.
2. Esperar las recargas de PostgREST incluidas en las migraciones de esquema; si PostgREST devuelve `PGRST202`, `PGRST205` o errores de schema cache, forzar la recarga y no continuar hasta verificar el esquema por REST/RPC. La cuarta migración solo limpia datos y no añade RPC ni cambia el esquema.
3. Verificar las tablas `research_snapshots`, `messaging_drafts`, `messaging_draft_versions`, `outbound_dispatches`, `outbound_quota_reservations`, `outbound_contact_quota_buckets` y `lead_research_jobs`, junto con RLS, grants, claves foráneas y la FK diferida de la versión actual.
4. Verificar los RPC de drafts (`create_messaging_draft_v1`, `append_messaging_draft_revision_v1`), cuota (`reserve_outbound_contact_quota_v1`, `release_outbound_contact_quota_v1`, `consume_antonia_daily_quota_v1`), claim atómico de research (`claim_lead_research_request_v1`, `consume_lead_research_request_quota_v1`, `mark_lead_research_request_submitting_v1`, `store_lead_research_request_terminal_v1`, `finalize_lead_research_request_terminal_v1`, `complete_lead_research_request_claim_v1`, `release_lead_research_request_claim_v1`, `fail_lead_research_request_claim_v1`, `mark_lead_research_request_unknown_v1`), reconciliación (`claim_outbound_dispatch_reconciliation_v1`, `abandon_outbound_dispatch_reconciliation_v1`, `repair_reconciled_sent_dispatch_history_v1`), inbound (`ingest_inbound_reply_v1`, `record_inbound_unsubscribe_v1`), operaciones de enrichment (`claim_antonia_quota_operation_v1`, `mark_antonia_quota_operation_submitted_v1`, `complete_antonia_quota_operation_v1`, `release_antonia_quota_operation_v1`) y privacidad (`lookup_research_messaging_subject_v1`, `delete_research_messaging_subject_v1`, `delete_research_messaging_retention_v1`). Confirmar las firmas y llamadas por PostgREST, que los RPC de drafts permiten `authenticated`/`service_role`, y que cuota, claim de research, reconciliación, inbound, operaciones de enrichment y privacidad quedan solo para `service_role`.
5. Probar las restricciones de estado: drafts `draft|ready|archived`; research jobs `queued|running|completed|partial|insufficient_data|failed|cancelled`; dispatches `pending|sending|sent|failed|deferred|unknown`. Incluir en staging reserva/liberación y settlement de cuota, una única propiedad del claim ante solicitudes concurrentes, consumo único de cuota por request, release/reclaim seguro antes de enviar al proveedor, estados de proveedor submitted/failed/unknown, transición y reintento de `deferred`, claim/abandon/reparación de reconciliación, outcome desconocido sin reenvío inmediato, y lookup/delete/retention de privacidad.
6. Verificar después de la cuarta migración que no quedan filas de `unsubscribed_emails` con `reason = 'reply:negative'` y que las bajas reales con otros motivos se conservan.
7. Solo después de aplicar y verificar las seis migraciones puede aprobarse el gate para iniciar el despliegue de la app y Firebase Functions. Si falta `20260813100000_atomic_daily_quota.sql`, enrichment/research falla cerrado; si falta `20260813103000_atomic_lead_research_request_claim.sql`, el alta de research falla cerrado; si faltan las migraciones quinta o sexta, fallan cerrado la ingesta inbound o las operaciones idempotentes de enrichment. Cualquier archivo faltante bloquea el rollout. Un despliegue app-first también deja los envíos outbound deshabilitados por diseño (fail closed) y no debe usarse como orden normal de rollout.
8. Ejecutar smoke tests autenticados de creación/revisión de draft, dispatch idempotente sin envío real, cuota, claim de research, reconciliación y privacidad. Habilitar cron jobs al final, primero como canary y observando logs/errores.

Rollback/canary: mantener los cron jobs deshabilitados hasta completar los smoke tests; si falla el gate, detener el rollout y revertir app/functions al release compatible sin intentar deshacer datos a ciegas.

## Scheduler de producción

Firebase Scheduled Functions es la única propietaria de los workers, campanas, reconciliaciones, observabilidad Apollo, reply sync, retencion de privacidad y rollups de ANTON.IA. Al desplegar Functions, Firebase administra los Cloud Scheduler jobs subyacentes.

| Carga | Function | Cadencia | Notas |
| --- | --- | --- | --- |
| Native research | `nativeResearchTick` | cada minuto | No hace trabajo hasta que `NATIVE_RESEARCH_SCHEDULER_ENABLED=true`. |
| Preparación de secuencias | `researchSequencePreparationTick` | cada minuto | Bridge `/api/cron/research-sequences`; requiere la migración de preparaciones. Genera borradores, no envía. |
| Campanas | `campaignProcessingTick` | cada 5 minutos | Invoca `/api/cron/campaigns-v2` y `/api/cron/bulk-campaigns`. Las campañas antiguas (v1, `/api/cron/process-campaigns`) ya no se despiertan desde el 1 nov 2026 (auditoría K2): la ruta solo hacía una simulación. |
| Reconciliacion outbound | `outboundReconciliationTick` | cada 5 minutos | Invoca `/api/cron/outbound-reconciliation`. |
| Reconciliacion Apollo | `apolloReconciliationTick` | cada 5 minutos | Recupera callbacks y polling pendientes mediante `/api/cron/apollo-reconciliation`. |
| Uso Apollo y saldo de Apify | `apolloUsageTick` | cada hora | Captura snapshots sanitizados mediante `/api/cron/apollo-usage`. En la misma pasada lee el saldo del plan de Apify (`/v2/users/me/limits`), lo guarda en `antonia_provider_usage_snapshots` (`provider = 'apify'`) y escribe a `APIFY_ALERT_EMAILS` cuando quedan `APIFY_LOW_CREDIT_USD` (US$0,10) o menos y cuando se acaba: un correo de cada tipo por ciclo y límite, por Resend. Si el correo falla, lo reintenta en la pasada siguiente. También lee los créditos de Apollo (`lead_credit` del mismo snapshot) y de Reoon (`check-account-balance`) y escribe a `PROVIDER_ALERT_EMAILS` cuando queda una décima del plan o menos (50 créditos en Reoon; `APOLLO_LOW_CREDITS`, `REOON_LOW_CREDITS`) y cuando se acaban; vuelve a avisar solo después de una lectura con saldo (`src/lib/server/provider-alerts.ts`). |
| Reply sync | `replySyncTick` | cada 5 minutos | Invoca `/api/cron/reply-sync` por par organizacion/usuario. |
| Retencion de privacidad | `privacyRetentionTick` | 03:30 UTC diario | Invoca `/api/cron/privacy-retention`. |
| Rollups ANTON.IA | `antoniaRollupsTick` | 00:10 UTC diario | Invoca `/api/cron/antonia-rollups`. |
| Informe semanal | `weeklyReportsTick` | Lunes, 08:00 a 10:30 de Chile, cada 30 minutos | Invoca `/api/cron/weekly-reports`: el informe de la semana anterior a quien lo activó, desde su propio correo conectado. Cada pasada envía un lote y salta lo ya enviado; `WEEKLY_REPORTS_EMAIL=off` detiene todo envío. |
| Avisos | `dailyAlertsTick` | Lunes a viernes, 08:00 a 09:30 de Chile, cada 30 minutos | Invoca `/api/cron/daily-alerts`: de martes a viernes, un correo por persona y día solo cuando hay algo concreto que hacer; el lunes, solo a los equipos con «Contacto del día» ese día y cuando sus contactos están listos. El aviso lleva lo que haya (respuestas, compromisos, contactos con correo, investigaciones listas, oportunidades que cierran, meta atrasada), por Resend desde la dirección de Yago (`RESEND_API_KEY`) o, sin Resend, desde su correo conectado o el buzón de informes. Cada pasada envía un lote y salta lo ya avisado; `DAILY_ALERTS=off` lo detiene. |
| Contacto del día | `leadDropsTick` | Lunes a viernes, 02:00 a 07:40 de Chile, cada 20 minutos | Invoca `/api/cron/lead-drops`: cada equipo en los días de su plan (`organizations.lead_drop_weekdays`; por defecto martes, miércoles y viernes), los contactos nuevos de cada persona (`lead_drop_size`; por defecto uno) con la búsqueda gratuita de Apollo, su breve investigación y un primer correo con seguimientos de la Redactora; el aviso de las 8:00 los lleva. `LEAD_DROPS_ENABLED=off` lo detiene y `LEAD_DROPS_MONTHLY_USD` (US$3 por defecto) topa el gasto del mes. |
| Oportunidades comerciales | `commercialOpportunitiesTick` | Cada hora, al minuto 15 (Plan 15) | Invoca `/api/cron/commercial-opportunities`, que busca para cada organización en sus días y a su hora (08:00 todos los días por omisión): licitaciones y Compra Ágil (con el ticket de Mercado Público de un miembro de la organización) y avisos de JSearch dentro del tope mensual. |

Cada función programada corre con un sexto de CPU y 256 MiB (`BRIDGE` en `functions/index.ts`, desde el 4 de diciembre de 2026). Solo llaman a la app y esperan su respuesta, y Cloud Run cobra toda la espera a la CPU que la función tiene. Con el valor por defecto de Firebase, una CPU completa por función, esas esperas eran el 38 % de la factura del proyecto: la sincronización de respuestas espera unos 110 segundos cada 5 minutos, y dos de los ticks de cada minuto, unos 10 segundos cada uno.

Lo que la app hace en cada tick también se cobra dos veces (la función que espera y la app que responde), así que una pasada sin trabajo debe terminar rápido:

- **Cowork** (`processCoworkQueue`): antes de preguntar persona por persona en cada cola, una lectura por cola dice si hay algo que tomar o recuperar (`coworkPendingWork`, `src/lib/server/cowork/pending-work.ts`). Una pasada ociosa pasó de unas 45 consultas, unos 9 segundos, a 5 lecturas en paralelo. Si una lectura falla, esa cola se pregunta como antes.
- **Oportunidades** (`/api/cron/opportunity-workspace`): el trabajo del día se encola cada 10 minutos (`dailyEnqueueDue`), no cada minuto. Sus claves llevan el día, así que encolarlo más seguido no agregaba nada.
- **Respuestas** (`/api/cron/reply-sync`): se leen los buzones de 4 personas a la vez (`eachConcurrently`). Los hilos de cada persona se siguen leyendo uno tras otro.
- **Cada cuánto se revisa un hilo** (`replySyncDueFilter`): cada 5 minutos si se envió, se le hizo seguimiento o tuvo respuesta en los últimos 7 días; cada 30 minutos hasta 30 días después del envío; cada 3 horas después de eso. Antes se revisaba cada hilo cada 5 minutos: unas 3.000 lecturas de buzón por hora para 1.000 hilos, casi todos de hace semanas y sin respuesta.

Al desplegar las funciones, `functions/.env.leadflowai-3yjcy` (no está en el repositorio) debe traer `NATIVE_RESEARCH_SCHEDULER_ENABLED=true` y `COWORK_SCHEDULER_ENABLED=true`: un despliegue sin ese archivo deja ambos ticks sin hacer nada. Despliega las funciones por nombre (`--only functions:replySyncTick,...`) para no tocar `ssrleadflowai3yjcy`, la función de Hosting antigua.

No agregues estas cargas a Vercel, App Hosting ni a un Cloud Scheduler HTTP externo. `vercel.json` ya no programa ningún cron: SUPL.IA se retiró junto con el suyo (3 oct 2026).

El agente de misiones (`antoniaTick`, `antoniaTickHttp`, el worker legacy y `GET /api/cron/antonia`) se retiró el 1 de octubre de 2026; su trabajo lo asume Cowork (`docs/retiro-agente-antonia.md`). Los ticks restantes usan `onSchedule`, por lo que Firebase configura su binding IAM con Cloud Scheduler al desplegar; verificarla antes de habilitarlos. El bridge `/api/cron/native-research` acepta solo `LEAD_RESEARCH_WORKER_SECRET`. Los bridges de campanas, reconciliacion, uso Apollo, replies, privacidad y rollups aceptan solo `FIREBASE_SCHEDULER_SECRET` en `x-firebase-scheduler-secret` junto con `x-scheduler-owner: firebase-functions`; no aceptan `CRON_SECRET` ni `x-cron-secret`.

`replySyncTick` solo procesa pares organizacion/usuario presentes en `contacted_leads` con `organization_id`; no infiere una organizacion para datos legacy sin scope. Esas filas requieren una reparacion de datos separada antes de poder reconciliarse de forma segura.

El endpoint manual `nativeResearchTickHttp` es IAM-private. Un trigger manual debe tener `roles/run.invoker`, presentar un ID token con la audiencia del servicio en `Authorization` y enviar su secreto manual dedicado en `x-manual-trigger-secret`. App Hosting y Vercel no deben invocarlos.

Pasos de plataforma antes del deploy:

1. Crear o rotar `LEAD_RESEARCH_WORKER_SECRET`, `FIREBASE_SCHEDULER_SECRET` y `NATIVE_RESEARCH_MANUAL_TICK_SECRET` en Firebase Secret Manager. Ninguno debe reutilizar `CRON_SECRET` ni `INTERNAL_API_SECRET`.
2. Entregar `FIREBASE_SCHEDULER_SECRET` tambien al runtime Next de destino (App Hosting o Vercel). `scripts/apphosting-sync-secrets.sh` lo solicita y concede acceso para App Hosting.
3. Configurar `ANTONIA_APP_URL` o `APP_URL` en Functions con la URL HTTPS del runtime Next de destino para que todos los ticks alcancen sus bridges autenticados.
4. Desplegar primero las rutas Next y la eliminacion de cron de Vercel, y despues `firebase deploy --only functions`. Verificar que Firebase cree o actualice los jobs de Cloud Scheduler (y que borre `antoniaTick`, `antoniaTickHttp` y `antoniaWorker`, retirados) y que Vercel no conserve los jobs retirados.
5. Conceder `roles/run.invoker` solo a la cuenta de servicio operativa que pueda disparar manualmente los endpoints privados. Los ticks `onSchedule` no exponen endpoints HTTP publicos: dejar que Firebase gestione la binding del job de Cloud Scheduler y, si una politica de organizacion la bloquea, concederla solo a la identidad del job correspondiente, nunca a `allUsers`.
6. Las bindings de App Hosting `ANTONIA_FIREBASE_TICK_URL` y `ANTONIA_FIREBASE_TICK_SECRET` ya se retiraron de `apphosting.yaml` junto con el agente. El secreto histórico `ANTONIA_TICK_SECRET` sigue en uso como `CRON_SECRET`: rotarlo es un paso aparte.

## Avisos de saldo de los servicios

Cada servicio que la app paga avisa por correo cuando le queda poco y cuando se acaba. Los avisos van a `PROVIDER_ALERT_EMAILS` (o a `APIFY_ALERT_EMAILS` si aquella no está) y salen por Resend; el aviso de Resend, y cualquiera que Resend no acepte, sale del buzón conectado de quien lo recibe. Cada aviso queda en `antonia_provider_usage_snapshots` con `source = 'provider_alert'` (los de Apify, con `provider = 'apify'` y `usage.alert`).

| Servicio | Cómo se sabe | Cuándo avisa |
| --- | --- | --- |
| Apify | Saldo del plan, cada hora (`apify-credit.ts`) | US$0,10 o menos, y sin saldo; una vez por ciclo y límite |
| Apollo | Créditos `lead_credit` del snapshot horario | Una décima del plan o menos (`APOLLO_LOW_CREDITS`), y sin créditos; de nuevo tras una recarga |
| Reoon | `check-account-balance`, cada hora, y su rechazo al verificar | 50 créditos o menos (`REOON_LOW_CREDITS`), y sin créditos o con la clave rechazada |
| JSearch | Encabezados de RapidAPI en cada consulta, y su rechazo | Una décima de las consultas del plan o menos (`JSEARCH_LOW_CREDITS`), cupo mensual acabado o clave rechazada |
| OpenAI y Claude | Su error de saldo (`insufficient_quota`, `credit balance is too low`) | Al primer error; a lo más una vez al día mientras siga |
| Serper | Su rechazo (401/403, o 400/402 por créditos) | Igual: a lo más una vez al día |
| Resend | Su rechazo (401/403, o 429 por cupo diario o mensual) | Igual, y sale desde el buzón conectado |

`PROVIDER_ALERTS=off` apaga los avisos que nacen de un error (los de saldo siguen en el tick horario). Mercado Público, Google, Microsoft y Supabase no tienen créditos que se acaben por uso de la app.

## Verificaciones previas al release

Antes de desplegar ejecuta:

```bash
npm run verify:prod-config
npm run verify:scheduler-ownership
npm run build
```

Checklist manual breve:

- Confirmar que `APOLLO_API_KEY` existe solo en el gateway, que `ENRICHMENT_SERVICE_SECRET` coincide entre gateway y Next, y que `INTERNAL_API_SECRET`, `UNSUBSCRIBE_TOKEN_SECRET`, `CRON_SECRET`, `LEAD_RESEARCH_WORKER_SECRET`, `FIREBASE_SCHEDULER_SECRET` y `SUPABASE_SERVICE_ROLE_KEY` existen en sus runtimes server-only
- Confirmar que `chrome-extension.pem` no viaja en el artefacto final ni en imágenes de runtime
- Verificar los nueve ticks propietarios en Cloud Scheduler y revisar sus logs de Firebase Functions
- Ejecutar `GET /api/cron/process-campaigns?dryRun=1&includeDetails=1` con `x-firebase-scheduler-secret` y `x-scheduler-owner: firebase-functions`
- Verificar callback opaco, polling y settlement idempotente de Apollo sin exponer PII ni secretos en URLs o logs

## Pruebas manuales
Los siguientes escenarios se ejecutan tras cada despliegue mayor. Se documentan aquí los pasos y observaciones necesarias; si el entorno no está disponible (por ejemplo, en este contenedor) marca el resultado como bloqueado e indica la causa.

| Prueba | Pasos resumidos | Resultado | Observaciones |
| --- | --- | --- | --- |
| Registro | 1. Abrir la app en modo incógnito. 2. Completar formulario de alta y confirmar correo. 3. Validar creación en Firestore. | Bloqueada | Requiere credenciales de Firebase Auth y dominio configurado. |
| Login | 1. Abrir sesión en navegador primario. 2. Autenticarse con Azure AD/Google. 3. Confirmar acceso a panel principal. | Bloqueada | No se dispone de proveedores OAuth configurados en este entorno. |
| Migración de datos heredados | 1. Ejecutar el proceso aprobado. 2. Revisar logs de sincronización. 3. Validar métricas en Firestore. | Bloqueada | Requiere acceso al origen histórico y un entorno de prueba. |
| Sincronización multi-navegador | 1. Abrir sesión en dos navegadores. 2. Lanzar sincronización en uno. 3. Confirmar actualización en el otro. | Bloqueada | Requiere despliegue con hosting público para verificar websockets. |

> **Nota:** Actualiza la columna de resultado cuando ejecutes las pruebas en un entorno con credenciales válidas.
