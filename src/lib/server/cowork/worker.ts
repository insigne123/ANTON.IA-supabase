import { claimForCoworkUsers } from './worker-users';
import { coworkContinueTask } from '@/lib/cowork/continuation-messages';
import { generateStructuredWithTelemetry } from '@/ai/openai-json';
import { coworkClarificationAnswer, coworkDecisionSchema, coworkRescueNote, runCoworkReadLoop, type CoworkObservation, type CoworkRejection } from '@/lib/cowork/agent-loop';
import { COWORK_RESCUE_MIN_MS, COWORK_RESCUE_REASONING_EFFORT, COWORK_RESCUE_TIMEOUT_MS, coworkRescueModel } from '@/lib/cowork/rescue-model';
import { coworkDecisionTimeoutMs, coworkReasoningEffort, coworkTurnCeiling, type CoworkTurnBudget } from '@/lib/cowork/turn-budget';
import { coworkFailureCategory, coworkFailureMessage } from '@/lib/cowork/failure-messages';
import { coworkAsChatMessage, coworkAsFarewell, coworkAsksChatMessage, coworkIsFarewell, polishCoworkAnswer } from '@/lib/cowork/answer-quality';
import { coworkProfileChangeLabel } from '@/lib/cowork/profile-proposal';
import { getSupabaseAdminClient } from '@/lib/server/supabase-admin';
import { requireCoworkWorkerAccess } from './access';
import { coworkImageBlock } from './image-view';
import { coworkOpportunitiesSection } from './opportunities-section';
import { coworkWorkerConfigured } from './runs';
import { loadCoworkHistory } from './conversation-context';
import { loadCoworkThreadRecall } from './thread-recall';
import { coworkWithRecallArchive } from '@/lib/cowork/thread-recall';
import { loadCoworkThreadMemory, saveCoworkThreadMemory } from './thread-memory';
import { coworkThreadMemoryContext, coworkPendingProposalMemory, type CoworkThreadMemory } from '@/lib/cowork/thread-memory';
import { processCoworkSearchQueue } from './external-search';
import { processCoworkDraftQueue } from './draft-from-research';
import { processCoworkResearchNotices } from './research-notice';
import { coworkSchedulesEnabled, processCoworkSchedules } from './schedules';
import { coworkExecutionPolicy, coworkEffectCanAutoApprove, coworkRequestApprovesEffect } from '@/lib/cowork/execution-policy';
import { coworkThreadBudgets } from '@/lib/cowork/thread-budget';
import { loadCoworkThreadStats } from './thread-stats';
import { getDailyQuotaStatus, getEffectiveDailyQuotaLimits } from '@/lib/server/daily-quota-store';
import { coworkOperationHash, createCoworkOperationGateway } from './operations';
import { coworkReadCapabilities } from './read-capabilities';
import { anthropicModel } from '@/lib/agent-harness/anthropic';
import { coworkHarnessSettings } from '@/lib/cowork/harness-config';
import { coworkHarnessTelemetry, runCoworkTurn } from '@/lib/cowork/harness-turn';
import { processCoworkEffectQueue, resolveCoworkEffect, admitCoworkContinuation } from './effects';
import { coworkTaskGraph, coworkTaskNextNode, coworkTaskReadyEffect, coworkTaskReadyNode } from '@/lib/cowork/task-graph';
import { getCurrentNativeDraft } from '@/lib/server/native-drafts';
import { hashMessagingDraftContent } from '@/lib/messaging-contracts';
import { stageCoworkCampaignDefinition } from './campaign-ops';
import { MAIL_PROVIDER_LABEL } from '@/lib/mail-sender';
import { stageCoworkCode } from './code-runner';
import { hashCoworkCodeProposal } from '@/lib/cowork/code-proposal';
import { getBulkCampaign } from '@/lib/server/bulk-campaigns';
import { resolveCoworkSender } from './sender';
import { coworkAgentInstructions } from '@/lib/cowork/agent-instructions';
import { coworkDecisionContext, coworkReplyLanguage, coworkTimeZone } from '@/lib/cowork/decision-context';
import { loadCoworkUserContext } from './user-context';
import { coworkWorkspaceEnabled, loadCoworkWorkspace } from './workspace';
import { loadCoworkPreviousVersions } from './previous-versions';
import { reserveCoworkModelCall } from './model-budget';
import { coworkAnswerHoldEnabled, coworkDraftWriter, coworkStreamingEnabled } from './live-draft';
import { coworkVoicePassEnabled, coworkWriterEfforts, coworkWriterEnabled, coworkWriterModels, coworkWriterTurn } from './writer-run';
import { voiceSamplesFor } from '@/lib/server/voice-own-samples';
import { COWORK_JUDGE_HELD_TIMEOUT_MS, coworkJudgeModel, coworkJudgeTurn } from './judge-run';
import { coworkJevShadow, coworkReviewEngine } from '@/lib/cowork/review-engine';
import { coworkSearchDefaults } from '@/lib/cowork/search-scope';
import { askJev } from '@/lib/server/jev';
import { recordCoworkModelUsage } from './model-usage';
import { stageCoworkProfileUpdate } from './profile-update';
import { stageCoworkSavedSearchCreate, stageCoworkSavedSearchUpdate, stageCoworkSavedSearchDelete } from './saved-search-ops';
import { parseCoworkCampaignStopTarget } from './campaign-stop';
import { stageCoworkCrmRecordUpdate } from './crm-record-update';
import { stageCoworkCampaignPrepare } from './campaign-prepare';
import { stageCoworkCrmAssign } from './crm-assign';
import { stageCoworkExceptionResolve } from './exception-resolve';
import { stageCoworkMissionControl } from './mission-control';
import { stageCoworkMessageContextUpdate } from './message-context';
import { stageCoworkEnrichBatch } from './enrich-batch';
import { stageCoworkSendBatch } from './send-batch';
import { coworkContactsImportEnabled, stageCoworkContactsImport } from './contacts-import';
import { stageCoworkReplyThread } from './reply-thread-effect';
import { coworkCampaignRetryEnabled, stageCoworkCampaignRetry } from './campaign-retry';
import { coworkPhoneRevealEnabled, stageCoworkPhoneReveal } from './enrich-phone';
import { coworkReplyThreadEnabled } from './thread-read';
import { coworkLinkedinBatchEnabled, stageCoworkLinkedinBatch } from './linkedin-batch';
import { coworkEffectAlreadyDone, coworkPrepareBatchEnabled, stageCoworkPrepareBatch } from './prepare-batch';
import { coworkIntentPromptsEnabled, coworkTurnIntents } from '@/lib/cowork/intents';
import { coworkCodeArtifactsEnabled, coworkDesignerModel, coworkDesignerTurn } from './designer-run';
import { coworkAnalystEnabled, coworkAnalystModel, coworkAnalystTurn } from './analyst-run';
import { coworkArtifactStore } from './artifact-store';
import { coworkPreferencesEnabled, stageCoworkPreference } from './preference';
import { coworkTasksEnabled, loadCoworkActiveTask, recordCoworkTaskProgress, recordCoworkTaskStep, stageCoworkTaskPlan } from './task';
import { coworkTaskApproves, coworkTaskContext, coworkTaskPlanOverBudget, coworkTaskThreadBudget } from '@/lib/cowork/task-plan';
import { stageCoworkLinkedinInvite, stageCoworkLinkedinMessage } from './linkedin-jobs';
import { coworkPendingWork } from './pending-work';
import { coworkSpecialistQueueEnabled, CoworkSpecialistsDeferred, enqueueCoworkSpecialists,
  loadCoworkSpecialistResume, processCoworkSpecialistQueue } from './specialist-queue';

/** Fase 1 (CW-06): fairness signal. When a queue item was served in the previous
 * tick, a waiting conversation run goes first so queues can never starve replies.
 * Fail-open to the historical order when the signal is unreadable. */
async function servedQueueRecently(
  client: ReturnType<typeof getSupabaseAdminClient>,
): Promise<boolean> {
  try {
    const since = new Date(Date.now() - 150000).toISOString();
    const checks = await Promise.all([
      client.from('cowork_search_proposals').select('run_id').eq('status', 'executing').gt('started_at', since).limit(1),
      client.from('cowork_effect_proposals').select('run_id').eq('status', 'executing').gt('updated_at', since).limit(1),
      client.from('cowork_draft_requests').select('run_id').eq('status', 'executing').gt('started_at', since).limit(1),
    ]);
    return checks.some(check => !check.error && (check.data || []).length > 0);
  } catch {
    return false;
  }
}

/** Read-only worker: bounded app queries and drafting; no implicit mutations. */
export async function processCoworkQueue() {
  if (process.env.COWORK_ENABLED !== 'true' || !coworkWorkerConfigured()) return { processed: 0 };
  const client = getSupabaseAdminClient();
  // Research that finished goes back to its conversation as a new turn, which this same pass can take.
  await processCoworkResearchNotices({ client });
  // Scheduled tasks that are due start their own conversations (COWORK_SCHEDULES_ENABLED); the same pass can take them.
  if (coworkSchedulesEnabled()) await processCoworkSchedules({ client: client as never });
  // Only the queues with something to take are asked, person by person (pending-work.ts): an idle pass is five reads.
  const pending = await coworkPendingWork(client);
  if (pending.runs && await servedQueueRecently(client)) {
    const conversation = await processCoworkConversationRun();
    if (conversation.claimed) return { processed: conversation.processed };
  }
  // Owner-approved effects first: they carry an explicit grant and unblock threads.
  if (pending.effects) {
    const effect = await processCoworkEffectQueue();
    if (effect.claimed) return { processed: effect.processed };
  }
  if (pending.drafts) {
    const draft = await processCoworkDraftQueue();
    if (draft.claimed) return { processed: draft.processed };
  }
  if (pending.searches) {
    const search = await processCoworkSearchQueue();
    if (search.claimed) return { processed: search.processed };
  }
  if (pending.specialists) {
    const specialist = await processCoworkSpecialistQueue();
    if (specialist.claimed) return { processed: specialist.processed };
  }
  if (!pending.runs) return { processed: 0 };
  const conversation = await processCoworkConversationRun();
  return { processed: conversation.processed };
}

async function processCoworkConversationRun(): Promise<{ claimed: boolean; processed: number }> {
  const client = getSupabaseAdminClient();
  const run = await claimForCoworkUsers(async (userId) => {
    const { data, error } = await client.rpc('cowork_claim_run', { p_user_id: userId });
    if (error) throw error;
    return data?.[0];
  });
  if (!run) return { claimed: false, processed: 0 };
  const scope = { userId: run.user_id, organizationId: run.organization_id };
  const controller = new AbortController();
  // Leave time for the terminal write before the route's 120-second deadline.
  const deadline = setTimeout(() => controller.abort(), 105000);
  const claimedAt = Date.now();
  const authorize = async () => {
    controller.signal.throwIfAborted();
    await requireCoworkWorkerAccess(client, scope);
    const current = await client.from('cowork_runs').select('status,lease_token').eq('id', run.id).single();
    if (current.error || current.data.status !== 'running' || current.data.lease_token !== run.lease_token) {
      controller.abort();
      controller.signal.throwIfAborted();
    }
  };
  let checking = false;
  const interval = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      await requireCoworkWorkerAccess(client, scope);
      const current = await client.from('cowork_runs').select('status,lease_token').eq('id', run.id).single();
      if (current.error || current.data.status !== 'running' || current.data.lease_token !== run.lease_token) controller.abort();
    } catch { controller.abort(); }
    finally { checking = false; }
  }, 3000);
  // The judge's row is closed even when the turn fails after it asked for a correction.
  let judgeTurn: ReturnType<typeof coworkJudgeTurn> | null = null;
  try {
    const telemetry: Array<{ model: string; durationMs: number }> = [];
    await authorize();
    const question = await client.from('cowork_run_events').select('payload').eq('run_id', run.id)
      .eq('user_id', scope.userId).eq('organization_id', scope.organizationId).eq('kind', 'clarification.requested').limit(1).maybeSingle();
    if (question.error) throw new Error('No se pudo verificar el alcance de la pregunta.');
    const clarificationOnly = Boolean(question.data);
    const history = await loadCoworkHistory(client, scope, run.parent_run_id || null);
    // Everything of the conversation before those turns (Memoria larga, 5 nov 2026): the earlier turns condensed, every external
    // search with its people and their ids, and the emails written before. Best effort: without it the turn reads its history as before.
    const recall = await loadCoworkThreadRecall(client, scope, run, {
      runIds: history.turns.map(turn => turn.runId),
      emailTitles: history.turns.flatMap(turn => (turn.blocks || []).flatMap(block => (block.type === 'email_draft' || block.type === 'sequence') && block.title ? [block.title] : [])),
    }).catch(error => { console.warn('[cowork] thread recall unavailable:', error instanceof Error ? error.message : error); return null; });
    // The whole conversation beyond the last turns: its first request and the memory the previous turns kept.
    const threadMemory = coworkThreadMemoryContext(await loadCoworkThreadMemory(client, scope, run,
      recall ? recall.branch : { runIds: history.turns.map(turn => turn.runId), complete: !history.olderTurnsOmitted })
      .catch(() => ({ firstRequest: null, memory: null })));
    // What the checks of a proposal read: the searches of the whole conversation first, then the turns of history, so a person of an
    // old search can be saved or prepared anchored to the run that found them (the last turn stays the last one).
    const checkedHistory = coworkWithRecallArchive(recall?.archive ?? [], history.turns);
    // Name, company and offer once per run: drafts get signed and pitched without spending reads.
    // With the account's state (Plan 13, COWORK_WORKSPACE_ENABLED): counts and today's agenda, read in parallel and never waited on long.
    // «Otra versión» (Plan 13): the answers already given to this same message, with the 👎 and why, so this one is different and better.
    const [baseContext, workspace, previousVersions] = await Promise.all([
      loadCoworkUserContext(client, scope),
      coworkWorkspaceEnabled() ? loadCoworkWorkspace(client, scope).catch(() => null) : Promise.resolve(null),
      loadCoworkPreviousVersions(client, scope, run),
    ]);
    const userContext = baseContext && workspace ? { ...baseContext, workspace } : baseContext;
    const reasoningEffort = coworkReasoningEffort();
    let waitingApproval = false;
    let pendingMemory: CoworkThreadMemory | null = null;
    const autonomyEnabled = process.env.COWORK_AUTONOMY_ENABLED === 'true';
    const executionPolicy = coworkExecutionPolicy(run.mode, autonomyEnabled);
    // Fase 1 (CW-06): thread budgets bound automatic chains. A single proposal
    // per run keeps these counts accurate for the whole conversational turn.
    // Long tasks (Plan 13, 4c): the approved plan this turn continues, if any. It has room for its steps, and what fits in it is
    // approved by itself below. Off unless COWORK_TASKS_ENABLED=true (it needs the task_plan effect, migration 20261007120000).
    const tasksEnabled = coworkTasksEnabled();
    const activeTask = tasksEnabled ? await loadCoworkActiveTask(client, scope, run.id).catch(() => null) : null;
    const budgets = coworkTaskThreadBudget(coworkThreadBudgets(run.mode, autonomyEnabled), activeTask);
    const stats = await loadCoworkThreadStats(client, scope, run.id);
    const limits = await getEffectiveDailyQuotaLimits({ userId: scope.userId, organizationId: scope.organizationId });
    // The credits left today, or null when they cannot be read: then each search and lookup checks them as it spends them.
    const searchQuota = await getDailyQuotaStatus({
      userId: scope.userId, organizationId: scope.organizationId, resource: 'search', limit: limits.leadSearch, strict: true,
    }).catch(() => null);
    const remainingSearches = searchQuota ? Math.max(0, (searchQuota.limit || 0) - (searchQuota.count || 0)) : null;
    // Reads run through the durable ledger: an identical query replays its
    // stored result instead of hitting the database again after a retry.
    const runLease = process.env.COWORK_OPERATION_LEASES_ENABLED === 'true' ? run.lease_token : undefined;
    const readCapabilities = coworkReadCapabilities(client, scope);
    const readGateway = createCoworkOperationGateway(client, readCapabilities, { authorize, runLease });
    const operationScope = { userId: scope.userId, organizationId: scope.organizationId, runId: run.id };
    // How much this turn may spend; the coordinator decides within it.
    const turnCeiling = coworkTurnCeiling();
    // The answer shows while it is being written (cowork_run_drafts); off, or without the
    // table, the turn works as before. Held, only its phase and cards show until it is final.
    const liveDraft = coworkStreamingEnabled() ? coworkDraftWriter(async (text, progress) => {
      const written = await client.rpc('cowork_write_run_draft', { p_run_id: run.id, p_token: run.lease_token, p_text: text, p_progress: progress });
      if (written.error) throw written.error;
      return written.data === true;
    }, { hold: coworkAnswerHoldEnabled(), onDisabled: reason => console.warn('[cowork] live draft off for this run:', reason instanceof Error ? reason.message : reason) }) : null;
    const writerEnabled = coworkWriterEnabled();
    // Importing contacts needs its staging table (M3): off until the migration is applied.
    const contactsImportEnabled = coworkContactsImportEnabled();
    // Sending a reply in the thread needs its staging table (reply_thread migration, applied in production) and the flag.
    const replyThreadEnabled = coworkReplyThreadEnabled();
    // Retrying failed sends needs the campaign_retry effect in the database (migration 20260930170000) and the flag.
    const campaignRetryEnabled = coworkCampaignRetryEnabled();
    // Revealing a phone costs ten credits a person: it needs the enrich_phone effect in the database (migration 20260930170000) and the flag.
    const phoneRevealEnabled = coworkPhoneRevealEnabled();
    // A batch of LinkedIn invitations or messages needs its staging table (batch migration, applied in production) and the flag.
    const linkedinBatchEnabled = coworkLinkedinBatchEnabled();
    // «Preparar contactos» (save, look up the email, research several people with one approval) needs its kind in the database
    // (migration 20261001210000); on unless COWORK_PREPARE_BATCH_ENABLED=false.
    const prepareBatchEnabled = coworkPrepareBatchEnabled();
    // «Oportunidades» is not part of Cowork (the section has its own assistant): whoever can open it is pointed there with a link.
    const opportunitiesSection = await coworkOpportunitiesSection(client, scope);
    // Code artifacts (Plan 12, 3b): the Designer writes them for the canvas. Off unless COWORK_CODE_ARTIFACTS_ENABLED=true.
    const codeArtifactsEnabled = coworkCodeArtifactsEnabled();
    // Remembering preferences with a card (Plan 12, 5) needs the memory_save kind (migration 20261006160000). Off unless
    // COWORK_PREFERENCES_ENABLED=true.
    const preferencesEnabled = coworkPreferencesEnabled();
    // The Analyst (Plan 12, 4b) answers questions about results with what the turn read. Off unless COWORK_ANALYST_ENABLED=true.
    const analystEnabled = coworkAnalystEnabled();
    const instructions = coworkAgentInstructions({
      turnCeiling,
      writer: writerEnabled,
      contactsImport: contactsImportEnabled,
      replyThread: replyThreadEnabled,
      campaignRetry: campaignRetryEnabled,
      phoneReveal: phoneRevealEnabled,
      linkedinBatch: linkedinBatchEnabled,
      prepareBatch: prepareBatchEnabled,
      opportunitiesSection,
      codeArtifacts: codeArtifactsEnabled,
      preferences: preferencesEnabled,
      analyst: analystEnabled,
      schedules: coworkSchedulesEnabled(),
      // A plan is proposed only outside a task: inside one, the turn does its next step.
      tasks: tasksEnabled && !activeTask,
      // Only the parts of the prompt this request needs (intents.ts), with COWORK_INTENT_PROMPTS_ENABLED=true; off, the whole prompt.
      intents: coworkIntentPromptsEnabled() ? coworkTurnIntents(run.message, history.turns) : null,
      externalSearch: process.env.COWORK_EXTERNAL_SEARCH_ENABLED === 'true',
      automaticExternalSearch: executionPolicy.automaticExternalSearch,
      threadBudget: `Hilo automático: paso ${stats.depth + 1} de ${budgets.maxDepth}. Efectos usados ${stats.effects}/${budgets.maxEffects}; búsquedas externas ${stats.searches}/${budgets.maxSearches}; borradores ${stats.drafts}/${budgets.maxDrafts}. ${remainingSearches === null ? 'Créditos disponibles hoy: no se pudieron leer; cada búsqueda los revisa al gastarlos.' : `Créditos disponibles hoy: ${remainingSearches} (1 por cada búsqueda de correo o perfil y cada investigación; buscar prospectos no gasta): no propongas gastar más.`} Si este es el último paso, cierra con el resumen final sin proponer más efectos ni búsquedas.`,
    });
    // Reads, notes, the plan and each agent's step, as events of the run.
    const recordEvent = async (payload: unknown) => {
      const recorded = await client.rpc('cowork_record_tool_result', {
        p_run_id: run.id, p_token: run.lease_token, p_payload: payload,
      });
      if (recorded.error || recorded.data !== true) throw new Error('Cowork run is no longer writable');
      if (activeTask?.deliveryEvents && payload && typeof payload === 'object') {
        activeTask.deliveryEvents.push({ runId: run.id, kind: 'tool.completed', payload: payload as Record<string, unknown> });
        activeTask.graph = coworkTaskGraph(activeTask.startRunId, activeTask.plan, activeTask.deliveryEvents);
      }
    };
    // The judge reads the coordinator's final answer and asks for one correction when it is worth it. Who reads it is
    // COWORK_REVIEW_ENGINE (the model, Jev, both or nobody); COWORK_JEV_SHADOW lets Jev answer next to it and only record.
    const reviewEngine = coworkReviewEngine();
    const jevShadow = coworkJevShadow();
    judgeTurn = reviewEngine !== 'off' || jevShadow ? coworkJudgeTurn({
      request: run.message, history: history.turns, userContext, signal: controller.signal, authorize,
      reserve: () => reserveCoworkModelCall(client, run.id, run.lease_token, 'judge'),
      generate: generateStructuredWithTelemetry,
      recordUsage: (reservationId, callTelemetry) => recordCoworkModelUsage(client, reservationId, run.lease_token, callTelemetry),
      record: recordEvent, liveDraft,
      timeLeft: () => 100000 - (Date.now() - claimedAt),
      model: coworkJudgeModel(),
      contactsImport: contactsImportEnabled,
      // Held, the person waits for the review before reading anything.
      ...(liveDraft?.held ? { callTimeoutMs: COWORK_JUDGE_HELD_TIMEOUT_MS } : {}),
      onCall: call => telemetry.push(call),
      engine: reviewEngine, jev: askJev, jevShadow,
    }) : null;
    // What every decision of the turn reads, the rescue's included (Plan 14, 2): the same instructions and the same context.
    const decisionSystemPrompt = `${instructions.systemPrompt}\n${coworkSpecialistQueueEnabled()
      ? 'specialists.review: una vez por turno, specialists [{role: analyst|researcher|verifier, objective, evidence: índices de observaciones actuales}]. Máximo dos roles distintos. Si necesitas esta revisión, reserva una decisión antes del último turno; mustAnswer exige responder.' + (process.env.COWORK_SPECIALIST_TOOLS_ENABLED === 'true'
        ? ' Cada tarea puede incluir read {action,input}: analyst permite metrics.overview/crm.record; researcher research.get_existing/leads.get; verifier privacy.contactability/crm.collaboration. Solo IDs observados en su evidencia. La revisión ve como máximo tres consultas del turno, contando cada read junto con las ya ejecutadas. No permite escrituras ni proveedores externos.'
        : ' Solo analizan datos observados; no asignes read porque las herramientas están deshabilitadas.')
      : 'specialists.review está deshabilitado.'}`;
    const replyLanguage = coworkReplyLanguage(run.message);
    const decisionPrompt = (observations: CoworkObservation[], mustAnswer: boolean, rejections: CoworkRejection[], turnBudget?: CoworkTurnBudget) =>
      JSON.stringify(coworkDecisionContext(instructions, {
        history, ...(recall?.context ? { threadRecall: recall.context } : {}), request: run.message, observations, mustAnswer, executionPolicy, userContext, turnBudget,
        ...(replyLanguage ? { replyLanguage } : {}),
        ...(threadMemory ? { threadMemory } : {}),
        ...(previousVersions.length ? { previousVersions } : {}),
        ...(activeTask ? { task: coworkTaskContext(activeTask) } : {}),
        ...(rejections.length ? { rejectedDecisions: rejections } : {}),
      }));
    // The rescue (Plan 14, 2): one last decision by COWORK_RESCUE_MODEL when the turn would fail, only with time and budget left.
    const rescueModel = coworkRescueModel();
    // COWORK_RUNTIME=harness: the coordinator is a Claude that works with tools (harness-turn.ts) instead of writing one decision per call.
    // Off by default; the loop below runs everything it does not take (a task resumed from its specialists, a question about a proposal).
    const harnessSettings = coworkHarnessSettings(process.env, scope.userId);
    const result = await (harnessSettings ? runCoworkTurn : runCoworkReadLoop)({
      harness: harnessSettings ? {
        model: anthropicModel({ model: harnessSettings.model }),
        system: decisionSystemPrompt,
        context: decisionPrompt([], false, []),
        capabilities: readCapabilities.filter(capability => capability.effect === 'read'),
        // COWORK_DOCUMENT_VISION=true: a Claude also looks at the pages of a document the agent reviews (needs pdftoppm or sharp in the server).
        documentReviewer: process.env.COWORK_DOCUMENT_VISION === 'true' ? anthropicModel({ model: process.env.COWORK_DOCUMENT_REVIEW_MODEL?.trim() || 'claude-haiku-5-5' }) : undefined,
        // COWORK_WEB_ENABLED=true: the agent can search the web and read pages (Anthropic runs both), within the budget of the turn.
        web: harnessSettings.web ?? undefined,
        // COWORK_SUBAGENTS_ENABLED=true: the coordinator can hand researches to Investigadoras that go at the same time. Their calls are reserved
        // under the role «delegate»; until the ledger knows it (migration 20261023130000) the reservation fails and the research is done by the coordinator.
        subagents: harnessSettings.subagents && harnessSettings.web ? {
          settings: harnessSettings.subagents,
          model: anthropicModel({ model: harnessSettings.subagents.model }),
          reserve: () => reserveCoworkModelCall(client, run.id, run.lease_token, 'delegate'),
          recordUsage: async (reservationId, response, durationMs) => {
            const call = coworkHarnessTelemetry(response, durationMs);
            await recordCoworkModelUsage(client, reservationId, run.lease_token, call);
            telemetry.push({ model: call.modelName, durationMs });
          },
        } : undefined,
        // A turn that Anthropic could not finish (key, credit, server) goes on with the coordinator loop; the run keeps the reason, as a rescue does.
        onFallback: reason => {
          console.warn('[cowork] harness turn handed to the coordinator loop:', reason);
          void client.from('cowork_run_events').insert({ run_id: run.id, user_id: scope.userId, organization_id: scope.organizationId,
            kind: 'turn.rescued', payload: { failure: 'harness_error', reason, model: harnessSettings.model } }).then(() => undefined, () => undefined);
        },
        effort: harnessSettings.effort, maxRounds: harnessSettings.maxRounds, maxReads: harnessSettings.maxReads, deadlineMs: turnCeiling.softDeadlineMs,
        reserve: () => reserveCoworkModelCall(client, run.id, run.lease_token, 'coordinator'),
        // The answer shows while the model writes it (the same live draft as the coordinator's decision): a correction is announced, not rewritten live.
        onAnswerPartial: liveDraft ? (prefix, correcting) => { if (liveDraft.held || !correcting) liveDraft.push(prefix); } : undefined,
        onAnswerReview: liveDraft ? () => { if (liveDraft.held) liveDraft.adjust(); else liveDraft.review(); } : undefined,
        flushAnswer: liveDraft ? () => liveDraft.flush() : undefined,
        recordUsage: async (reservationId, response, durationMs) => {
          const call = coworkHarnessTelemetry(response, durationMs);
          await recordCoworkModelUsage(client, reservationId, run.lease_token, call);
          telemetry.push({ model: call.modelName, durationMs });
        },
      } : undefined,
      message: run.message, runId: run.id, history: checkedHistory, signal: controller.signal, authorize, ceiling: turnCeiling,
      metricPeriods: !clarificationOnly,
      clarification: clarificationOnly,
      // Where a search looks when nobody said where (Plan 14, 1): «Perfil», or COWORK_DEFAULT_SEARCH_LOCATION (Chile).
      searchDefaults: coworkSearchDefaults(userContext),
      // Inside a long task the search keeps what the approved plan says («…de retail en Santiago»), not the automatic message.
      ...(activeTask ? { scopeRequest: [activeTask.plan.goal, ...activeTask.plan.steps.map(step => step.label)].join('. ') } : {}),
      resumedObservations: coworkSpecialistQueueEnabled() ? await loadCoworkSpecialistResume(client, scope, run.id) : undefined,
      review: coworkSpecialistQueueEnabled() ? async (tasks, observations) => {
        await authorize();
        return enqueueCoworkSpecialists(client, run.id, run.lease_token, tasks, observations);
      } : undefined,
      decide: async (observations, mustAnswer, rejections = [], turnBudget) => {
        const reservationId = await reserveCoworkModelCall(client, run.id, run.lease_token, 'coordinator');
        // The closing correction rewrites an answer already on screen: the page says it is
        // being reviewed and keeps it, instead of erasing it to write it again. Held, nothing
        // was on screen: the page says the answer is being adjusted.
        const correcting = rejections.some(rejection => rejection.action === 'answer');
        if (correcting) {
          if (liveDraft?.held) liveDraft.adjust();
          else liveDraft?.review();
        }
        const turn = await generateStructuredWithTelemetry({
          schema: coworkDecisionSchema,
          systemPrompt: decisionSystemPrompt + (clarificationOnly ? '\nEsta es una pregunta sobre una propuesta que sigue esperando aprobación en el hilo. Aclara su alcance, costo o consecuencia usando lo observado, en 2 a 4 frases. No crees, reemplaces, apruebes ni ejecutes efectos ni búsquedas externas; la propuesta original se conserva y se aprueba con el botón de su tarjeta: no cierres preguntando si la apruebas ni con una respuesta sugerida que diga que sí; si hay un paso siguiente distinto que sirva, ofrécelo.' : ''),
          prompt: decisionPrompt(observations, mustAnswer, rejections, turnBudget),
          openAiModel: process.env.COWORK_MODEL, allowDefaultModelFallback: false,
          provider: 'openai',
          maxAttempts: 1, timeoutMs: coworkDecisionTimeoutMs(reasoningEffort), maxOutputTokens: 6000, reasoningEffort,
          signal: controller.signal,
          onPartial: liveDraft && (liveDraft.held || !correcting) ? text => liveDraft.push(text) : undefined,
        });
        await liveDraft?.flush();
        await recordCoworkModelUsage(client, reservationId, run.lease_token, turn.telemetry);
        telemetry.push({ model: turn.telemetry.modelName, durationMs: turn.telemetry.durationMs });
        return turn.data;
      },
      rescue: rescueModel ? async (observations, rejections, failure) => {
        // Five seconds for the terminal write, and the call itself: without them the turn fails as before.
        const left = 100000 - (Date.now() - claimedAt) - 5_000;
        if (left < COWORK_RESCUE_MIN_MS) return null;
        const reservationId = await reserveCoworkModelCall(client, run.id, run.lease_token, 'coordinator').catch(() => null);
        if (reservationId === null) return null;
        if (liveDraft?.held) liveDraft.adjust();
        const turn = await generateStructuredWithTelemetry({
          schema: coworkDecisionSchema,
          systemPrompt: decisionSystemPrompt,
          prompt: decisionPrompt(observations, true, [...rejections, { action: 'turn', reason: coworkRescueNote(failure) }]),
          openAiModel: rescueModel, allowDefaultModelFallback: false, provider: 'openai',
          maxAttempts: 1, timeoutMs: Math.min(COWORK_RESCUE_TIMEOUT_MS, left), maxOutputTokens: 6000, reasoningEffort: COWORK_RESCUE_REASONING_EFFORT,
          signal: controller.signal,
        });
        await recordCoworkModelUsage(client, reservationId, run.lease_token, turn.telemetry);
        telemetry.push({ model: turn.telemetry.modelName, durationMs: turn.telemetry.durationMs });
        return turn.data;
      } : undefined,
      // Each rescue leaves its reason in the run, to learn which turns fail and why (best effort).
      onRescue: failure => {
        console.info('[cowork] turn rescued:', failure);
        void client.from('cowork_run_events').insert({ run_id: run.id, user_id: scope.userId, organization_id: scope.organizationId,
          kind: 'turn.rescued', payload: { failure, model: rescueModel } }).then(() => undefined, () => undefined);
      },
      execute: (action, value) => readGateway.invoke(operationScope, {
        capability: action, input: value,
        operationId: `cowork:${run.id}:${action}:${coworkOperationHash(value)}`,
      }, controller.signal),
      // An image files.read found is looked at by the agent with tools, from the person's own uploads (COW-11).
      seeImage: name => coworkImageBlock(client, scope, name),
      record: recordEvent,
      onWriteDelivery: activeTask?.graph ? async answer => {
        const node = coworkTaskReadyNode(activeTask.graph!, 'write');
        if (!node || !answer.blocks?.some(block => block.type === 'email_draft' || block.type === 'sequence')) return;
        await recordEvent({ action: 'assistant.written', input: '', result: { scope: 'task_delivery', stepId: node.id, blocks: answer.blocks } });
      } : undefined,
      // The Writer and the Reviewer write the emails when the coordinator hands them a brief.
      write: writerEnabled ? coworkWriterTurn({
        request: run.message, signal: controller.signal, authorize,
        // The product the person asked to promote in this conversation goes with the emails (Plan 5, decision 3).
        userContext: userContext && threadMemory?.memory?.offer ? { ...userContext, offerInPlay: threadMemory.memory.offer } : userContext,
        reserve: role => reserveCoworkModelCall(client, run.id, run.lease_token, role),
        // Each email in the voice of the person who sends it, from their own emails when they chose some («Tu voz»).
        ...(coworkVoicePassEnabled() ? { voice: { samples: () => voiceSamplesFor({ ...scope, client }) } } : {}),
        generate: generateStructuredWithTelemetry,
        recordUsage: (reservationId, callTelemetry) => recordCoworkModelUsage(client, reservationId, run.lease_token, callTelemetry),
        record: recordEvent, liveDraft,
        // Five seconds before the worker's deadline, for the terminal write.
        timeLeft: () => 100000 - (Date.now() - claimedAt),
        models: coworkWriterModels(),
        efforts: coworkWriterEfforts(),
        onCall: call => telemetry.push(call),
      }) : undefined,
      // The Designer writes a code artifact when the coordinator hands it a brief (artifact.create).
      design: codeArtifactsEnabled ? coworkDesignerTurn({
        request: run.message, userContext, signal: controller.signal, authorize,
        reserve: role => reserveCoworkModelCall(client, run.id, run.lease_token, role),
        generate: generateStructuredWithTelemetry,
        recordUsage: (reservationId, callTelemetry) => recordCoworkModelUsage(client, reservationId, run.lease_token, callTelemetry),
        record: recordEvent,
        timeLeft: () => 100000 - (Date.now() - claimedAt),
        model: coworkDesignerModel(),
        store: coworkArtifactStore(client, scope, run.id),
        onCall: call => telemetry.push(call),
      }) : undefined,
      // The Analyst writes the answer when the coordinator hands it a question about results (analysis.write).
      analyze: analystEnabled ? coworkAnalystTurn({
        request: run.message, userContext, history: history.turns, signal: controller.signal, authorize,
        reserve: role => reserveCoworkModelCall(client, run.id, run.lease_token, role),
        generate: generateStructuredWithTelemetry,
        recordUsage: (reservationId, callTelemetry) => recordCoworkModelUsage(client, reservationId, run.lease_token, callTelemetry),
        record: recordEvent, liveDraft,
        timeLeft: () => 100000 - (Date.now() - claimedAt),
        timeZone: coworkTimeZone(),
        model: coworkAnalystModel(),
        onCall: call => telemetry.push(call),
      }) : undefined,
      judge: judgeTurn?.review,
      contactsImport: contactsImportEnabled,
      replyThread: replyThreadEnabled,
      campaignRetry: campaignRetryEnabled,
      phoneReveal: phoneRevealEnabled,
      linkedinBatch: linkedinBatchEnabled,
      prepareBatch: prepareBatchEnabled,
      preferences: preferencesEnabled,
      tasks: tasksEnabled && !activeTask,
      onCorrection: verdict => judgeTurn?.corrected(verdict),
      offeredReads: process.env.COWORK_OFFERED_READS_ENABLED === 'true',
      userContext,
      remember: async memory => { if (!clarificationOnly) pendingMemory = memory; },
      proposeNote: async (leadId, note) => {
        if (clarificationOnly) throw new Error('Una aclaración conserva la propuesta y no reemplaza notas.');
        const proposed = await client.rpc('cowork_propose_note', {
          p_run_id: run.id, p_token: run.lease_token, p_lead_id: leadId, p_note: note,
        });
        if (proposed.error || proposed.data !== true) throw new Error('Could not prepare note review');
        waitingApproval = true;
      },
      proposeSearch: async (criteria, context) => {
        if (clarificationOnly) throw new Error('Una aclaración no admite nuevas búsquedas externas.');
        if (process.env.COWORK_EXTERNAL_SEARCH_ENABLED !== 'true') throw new Error('External search disabled');
        if (stats.searches >= budgets.maxSearches) throw new Error('Thread search budget exhausted');
        // Searching spends no credit (28 Oct 2026): the credits left today never stop a search.
        const proposed = await client.rpc('cowork_propose_search', { p_run_id: run.id, p_token: run.lease_token, p_criteria: criteria });
        if (proposed.error || proposed.data !== true) throw new Error('Could not prepare search review');
        waitingApproval = true;
        // Persisted run.mode is user input accepted by admission, never model output.
        // Database primary key permits at most one search proposal per run.
        // The flag is re-read here so revoking autonomy mid-flight stops admission.
        // A turn that read the open web proposes nothing that approves itself: the person decides, as in the other mode.
        const autonomous = executionPolicy.automaticExternalSearch && process.env.COWORK_AUTONOMY_ENABLED === 'true' && !context?.fromWeb;
        // The search of an approved task's plan runs by itself while the plan has a search left (Plan 13, 4c).
        const planned = !autonomous && activeTask !== null && coworkTaskApproves(activeTask, null, { searches: 1, credits: 0 });
        if (autonomous || planned) {
          await requireCoworkWorkerAccess(client, scope);
          const admitted = await client.rpc('cowork_claim_search', {
            p_run_id: run.id, p_user_id: scope.userId, p_organization_id: scope.organizationId, p_approve: true,
          });
          if (admitted.error) throw admitted.error;
          if (planned) await recordCoworkTaskStep(client, scope, run.id, { kind: 'search', searches: 1, credits: 0 });
        }
      },
      proposeEffect: async proposal => {
        if (clarificationOnly) throw new Error('Esta pregunta conserva la propuesta original y no admite efectos nuevos. Responde la aclaración.');
        if (stats.effects >= budgets.maxEffects) throw new Error('Thread effect budget exhausted');
        // Version-bound review: the proposal pins draftId:versionId:contentHash
        // so execution refuses anything else, even if the draft changed since.
        let targetId = proposal.targetId;
        let label = proposal.label;
        // What this proposal spends, as an approved task counts it (Plan 13, 4c): a looked-up email is a credit.
        let taskCredits = proposal.kind === 'enrich_contact' ? 1 : 0;
        // Saving someone already saved, looking up an email already looked up or researching someone already researched never
        // reaches the person as an approval: the model is told and moves on.
        const alreadyDone = await coworkEffectAlreadyDone(scope, proposal.kind, proposal.targetId);
        if (alreadyDone) throw new Error(alreadyDone);
        if (proposal.kind === 'send_email') {
          const draft = await getCurrentNativeDraft({ userId: scope.userId, organizationId: scope.organizationId, draftId: proposal.targetId });
          if (!draft || draft.channel !== 'email') throw new Error('Send target unavailable');
          const sender = await resolveCoworkSender(scope);
          targetId = `${draft.draftId}:${draft.versionId}:${hashMessagingDraftContent(draft)}:${sender.provider}:${sender.identityHash}`;
          label = `Enviar «${(draft.content.subject || 'sin asunto').slice(0, 60)}» desde ${sender.email}`.slice(0, 280);
        }
        if (proposal.kind === 'campaign_create') {
          if (!proposal.campaign) throw new Error('Missing campaign definition');
          const staged = await stageCoworkCampaignDefinition(scope, run.id, proposal.campaign, run.message);
          targetId = run.id;
          // The count of what was staged: the follow-ups the app wrote count too (campaign-ops.ts).
          label = `Crear campaña «${proposal.campaign.name.slice(0, 80)}» · ${staged.recipients} ${staged.recipients === 1 ? 'destinatario' : 'destinatarios'} · ${staged.messages} ${staged.messages === 1 ? 'correo' : 'correos'}${staged.followUpsAdded ? ` (${staged.followUpsAdded} ${staged.followUpsAdded === 1 ? 'seguimiento escrito' : 'seguimientos escritos'} por Cowork)` : ''} · desde ${MAIL_PROVIDER_LABEL[staged.provider]} · se guarda sin enviar`;
        }
        if (proposal.kind === 'campaign_activate' || proposal.kind === 'campaign_pause') {
          const campaign = await getBulkCampaign(
            { user: { id: scope.userId }, organizationId: scope.organizationId } as never, proposal.targetId);
          targetId = `${campaign.id}:${campaign.revision}:${campaign.review_hash}`;
          // The revision travels in targetId (what is approved); «(rev 1)» on the card was internal jargon.
          label = `${proposal.kind === 'campaign_activate' ? 'Aprobar y activar' : 'Pausar'} campaña «${String(campaign.definition?.name || 'sin nombre').slice(0, 80)}»`;
        }
        if (proposal.kind === 'code_execute') {
          if (!proposal.code) throw new Error('Missing code proposal');
          const staged = await stageCoworkCode(scope, run.id, proposal.code);
          const hash = hashCoworkCodeProposal(proposal.code);
          targetId = `code:${hash}`;
          const fileNote = staged.files > 0 ? ` · ${staged.files} archivo${staged.files === 1 ? '' : 's'}` : ' · sin archivos';
          label = `Ejecutar ${proposal.code.language} aislado${fileNote} (máx 120 s)`;
        }
        if (proposal.kind === 'profile_update') {
          if (!proposal.profile) throw new Error('Missing profile patch');
          const staged = await stageCoworkProfileUpdate(scope, run.id, proposal.profile);
          targetId = `profile:${staged.hash}`;
          label = coworkProfileChangeLabel(proposal.profile).slice(0, 280);
        }
        if (proposal.kind === 'saved_search_create') {
          if (!proposal.savedSearch || !('name' in proposal.savedSearch)) throw new Error('Missing saved-search proposal');
          const staged = await stageCoworkSavedSearchCreate(scope, run.id, proposal.savedSearch);
          targetId = `savedsearch:create:${staged.hash}`;
          label = `Guardar búsqueda «${String((proposal.savedSearch as { name?: string }).name || '').slice(0, 80)}»`;
        }
        if (proposal.kind === 'saved_search_update') {
          if (!proposal.savedSearch || !('id' in proposal.savedSearch)) throw new Error('Missing saved-search proposal');
          const staged = await stageCoworkSavedSearchUpdate(scope, run.id, proposal.savedSearch);
          targetId = `savedsearch:update:${staged.hash}`;
          label = 'Actualizar búsqueda guardada';
        }
        if (proposal.kind === 'saved_search_delete') {
          const id = (proposal.savedSearch as { id?: string } | undefined)?.id;
          if (!id) throw new Error('Missing saved-search proposal');
          const staged = await stageCoworkSavedSearchDelete(scope, run.id, { id });
          targetId = `savedsearch:delete:${staged.hash}`;
          label = 'Eliminar búsqueda guardada';
        }
        if (proposal.kind === 'campaign_stop_v2') {
          if (!proposal.campaignId || !proposal.enrollmentId) throw new Error('Missing campaign stop target');
          parseCoworkCampaignStopTarget(`campaign-stop:${proposal.campaignId}:${proposal.enrollmentId}`);
          targetId = `campaign-stop:${proposal.campaignId}:${proposal.enrollmentId}`;
          label = 'Detener seguimiento de campaña (lo enviado no se revierte)';
        }
        if (proposal.kind === 'crm_update_record') {
          if (!proposal.crmRecord) throw new Error('Missing CRM record patch');
          const staged = await stageCoworkCrmRecordUpdate(scope, run.id, proposal.crmRecord);
          targetId = `crmrecord:${staged.hash}`;
          label = `Actualizar ficha comercial (${staged.changed.join(', ')})`.slice(0, 280);
        }
        if (proposal.kind === 'campaign_prepare_draft_v2') {
          if (!proposal.stepId) throw new Error('Missing campaign step target');
          const staged = await stageCoworkCampaignPrepare(scope, run.id, proposal.stepId);
          targetId = `campaignprep:${staged.hash}`;
          label = 'Preparar borrador del paso para revisión (no envía nada)';
        }
        if (proposal.kind === 'crm_assign_lead') {
          if (!proposal.crmAssign) throw new Error('Missing collaboration assignment');
          const staged = await stageCoworkCrmAssign(scope, run.id, proposal.crmAssign);
          targetId = `crmassign:${staged.hash}`;
          label = `Colaboración: ${proposal.crmAssign.op === 'assign' ? 'asignar' : proposal.crmAssign.op === 'claim' ? 'reservar' : 'liberar'} contacto`;
        }
        if (proposal.kind === 'exception_resolve') {
          if (!proposal.exceptionResolve) throw new Error('Missing exception triage');
          const staged = await stageCoworkExceptionResolve(scope, run.id, proposal.exceptionResolve);
          targetId = `exception:${staged.hash}`;
          label = `Incidencia: marcar como ${proposal.exceptionResolve.action}`;
        }
        if (proposal.kind === 'mission_control') {
          if (!proposal.missionControl) throw new Error('Missing mission control');
          const staged = await stageCoworkMissionControl(scope, run.id, proposal.missionControl);
          targetId = `mission:${staged.hash}`;
          label = proposal.missionControl.targetStatus === 'paused' ? 'Pausar misión (omite tareas pendientes)' : 'Reactivar misión';
        }
        if (proposal.kind === 'message_context_update') {
          if (!proposal.messageContext) throw new Error('Missing message context patch');
          const staged = await stageCoworkMessageContextUpdate(scope, run.id, proposal.messageContext);
          targetId = `msgctx:${staged.hash}`;
          const names: Record<string, string> = { voice_examples: 'ejemplos de voz', prohibited_terms: 'términos prohibidos',
            required_terms: 'términos obligatorios', approved_claims: 'afirmaciones aprobadas', trial_offer: 'oferta de prueba',
            default_style_profile_id: 'estilo por defecto', role_cta: 'pedidos por rol', vertical_notes: 'notas por sector' };
          label = `Actualizar contexto de redacción (${staged.changed.map(key => names[key] || key).join(', ')})`.slice(0, 280);
        }
        if (proposal.kind === 'enrich_batch') {
          if (!proposal.enrichBatch) throw new Error('Missing batch targets');
          const staged = await stageCoworkEnrichBatch(scope, run.id, proposal.enrichBatch);
          targetId = `enrichbatch:${staged.hash}`;
          taskCredits = staged.costEstimate;
          label = `Buscar el correo de ${proposal.enrichBatch.length} contactos (máx. ${staged.costEstimate} crédito${staged.costEstimate === 1 ? '' : 's'})`;
        }
        if (proposal.kind === 'campaign_schedule_batch') {
          if (!proposal.scheduleBatch) throw new Error('Missing batch schedule');
          const staged = await stageCoworkSendBatch(scope, run.id, proposal.scheduleBatch);
          targetId = `sendbatch:${staged.hash}`;
          label = `Programar envíos · ${staged.recipients} destinatarios · ${staged.touches} pasos · ${staged.spacingMinutes} min entre envíos · desde ${staged.startDay}`;
        }
        if (proposal.kind === 'linkedin_invite') {
          if (!proposal.linkedinJob) throw new Error('Missing invite target');
          const staged = await stageCoworkLinkedinInvite(scope, run.id, { leadId: proposal.linkedinJob.leadId });
          targetId = `linkedinjob:${staged.hash}`;
          label = `Invitar en LinkedIn (sin nota) · ${staged.canonicalUrl}`;
        }
        if (proposal.kind === 'linkedin_message') {
          if (!proposal.linkedinJob?.message) throw new Error('Missing message target and text');
          const staged = await stageCoworkLinkedinMessage(scope, run.id,
            { leadId: proposal.linkedinJob.leadId, message: proposal.linkedinJob.message });
          targetId = `linkedinjob:${staged.hash}`;
          label = `Mensaje LinkedIn en cola · ${staged.canonicalUrl} · se ejecuta en tu navegador`;
        }
        if (proposal.kind === 'contacts_import') {
          if (!contactsImportEnabled) throw new Error('La importación de contactos no está disponible.');
          if (!proposal.contactsImport) throw new Error('Missing import file');
          const staged = await stageCoworkContactsImport(scope, run.id, proposal.contactsImport);
          targetId = `contactsimport:${staged.hash}`;
          label = staged.label;
        }
        if (proposal.kind === 'enrich_phone') {
          if (!phoneRevealEnabled) throw new Error('Revelar teléfonos no está disponible.');
          const staged = await stageCoworkPhoneReveal(scope, run.id, proposal.targetId);
          targetId = staged.targetId;
          label = staged.label;
        }
        if (proposal.kind === 'campaign_retry') {
          if (!campaignRetryEnabled) throw new Error('Reintentar envíos no está disponible.');
          const staged = await stageCoworkCampaignRetry(scope, run.id, proposal.targetId);
          targetId = staged.targetId;
          label = staged.label;
        }
        if (proposal.kind === 'reply_thread') {
          if (!replyThreadEnabled) throw new Error('Responder dentro del hilo no está disponible.');
          if (!proposal.replyThread) throw new Error('Missing reply');
          const staged = await stageCoworkReplyThread(scope, run.id, proposal.replyThread);
          targetId = `replythread:${staged.hash}`;
          label = staged.label;
        }
        if (proposal.kind === 'linkedin_invite_batch' || proposal.kind === 'linkedin_message_batch') {
          if (!linkedinBatchEnabled) throw new Error('Los lotes de LinkedIn no están disponibles.');
          if (!proposal.linkedinBatch) throw new Error('Missing batch people');
          const staged = await stageCoworkLinkedinBatch(scope, run.id, proposal.originRunId,
            proposal.kind === 'linkedin_invite_batch' ? 'invite' : 'message', proposal.linkedinBatch);
          targetId = `linkedinbatch:${staged.hash}`;
          label = staged.label;
        }
        if (proposal.kind === 'lead_prepare_batch') {
          if (!prepareBatchEnabled) throw new Error('Preparar contactos en lote no está disponible.');
          if (!proposal.prepareBatch) throw new Error('Missing batch people');
          const staged = await stageCoworkPrepareBatch(scope, run.id, proposal.prepareBatch);
          targetId = `preparebatch:${staged.hash}`;
          taskCredits = staged.cost.lookups;
          label = staged.label;
        }
        if (proposal.kind === 'memory_save') {
          if (!preferencesEnabled) throw new Error('Recordar preferencias no está disponible.');
          if (!proposal.preference) throw new Error('Missing preference');
          const staged = await stageCoworkPreference(scope, run.id, proposal.preference);
          targetId = staged.targetId;
          label = staged.label;
        }
        if (proposal.kind === 'task_plan') {
          if (!tasksEnabled) throw new Error('Las tareas largas no están disponibles.');
          if (activeTask) throw new Error('Ya hay una tarea en curso en este hilo: sigue con su siguiente paso.');
          if (!proposal.task) throw new Error('Missing task plan');
          const overBudget = remainingSearches === null ? null : coworkTaskPlanOverBudget(proposal.task, remainingSearches);
          if (overBudget) throw new Error(overBudget);
          const staged = await stageCoworkTaskPlan(scope, run.id, proposal.task);
          targetId = staged.targetId;
          label = staged.label;
        }
        const proposed = await client.rpc('cowork_propose_effect', {
          p_run_id: run.id, p_token: run.lease_token, p_kind: proposal.kind,
          p_origin_run_id: proposal.originRunId, p_target_id: targetId, p_label: label,
        });
        if (proposed.error || proposed.data !== true) throw new Error('Could not prepare effect review');
        waitingApproval = true;
        // Autonomous mode carries the user's standing grant: approve the exact
        // proposed effect so the queue executes it without another round-trip.
        // The flag is re-read here so revoking autonomy mid-flight stops admission.
        // Sends, campaign changes, code execution, profile, saved-search and
        // campaign-stop effects never self-approve: they always wait for a
        // human decision. Creating a paused draft is harmless and may proceed.
        if (coworkEffectCanAutoApprove(run.mode, process.env.COWORK_AUTONOMY_ENABLED === 'true', proposal.kind, { fromWeb: proposal.fromWeb })) {
          const approved = await resolveCoworkEffect(client, scope, run.id, true);
          if (!approved) throw new Error('Could not approve effect');
        } else if (!proposal.fromWeb && coworkRequestApprovesEffect(proposal.kind, run.message, history.turns.at(-1)?.reply)) {
          // The person asked for it in this message («investiga a Cristian…»): their words are the approval, no second question.
          const approved = await resolveCoworkEffect(client, scope, run.id, true);
          if (!approved) throw new Error('Could not approve effect');
        } else if (activeTask && coworkTaskApproves(activeTask, proposal.kind, { searches: 0, credits: taskCredits })) {
          // Inside an approved task's plan and limits (Plan 13, 4c): approved by the person when they approved the plan.
          // Sending, activating, LinkedIn or a bigger spend never fit, and wait for the person as always.
          const node = coworkTaskReadyEffect(activeTask.graph, proposal.kind);
          const targets = proposal.prepareBatch?.people.map(person => person.leadId || person.providerId).filter((id): id is string => Boolean(id)) ?? proposal.enrichBatch ?? [proposal.targetId];
          await recordCoworkTaskStep(client, scope, run.id, { kind: proposal.kind, searches: 0, credits: taskCredits,
            ...(node ? { stepId: node.id, targets } : {}) });
          const approved = await resolveCoworkEffect(client, scope, run.id, true);
          if (!approved) throw new Error('Could not approve effect');
        }
      },
    });
    await judgeTurn?.finish(result);
    // The emails of this turn's own answer deliver the task's write step, as the next turn will read them: the progress and the
    // next step count them now.
    const ownBlocks = 'blocks' in result ? result.blocks : null;
    if (activeTask?.deliveryEvents && ownBlocks?.some(block => block.type === 'email_draft' || block.type === 'sequence')) {
      activeTask.deliveryEvents.push({ runId: run.id, kind: 'run.completed', payload: { blocks: ownBlocks } });
      activeTask.graph = coworkTaskGraph(activeTask.startRunId, activeTask.plan, activeTask.deliveryEvents);
    }
    // Where the task's steps stand after this turn, shown under its answer. The work itself never depends on it.
    if (activeTask?.graph) await recordCoworkTaskProgress(client, scope, run.id, activeTask).catch(() => undefined);
    if (waitingApproval) {
      if (pendingMemory) await saveCoworkThreadMemory(client, scope, run,
        coworkPendingProposalMemory(pendingMemory, threadMemory?.memory ?? null));
      return { claimed: true, processed: 1 };
    }
    controller.signal.throwIfAborted();
    await requireCoworkWorkerAccess(client, scope);
    const answer = (() => {
      const polished = polishCoworkAnswer(clarificationOnly ? coworkClarificationAnswer(result) : result);
      if (coworkIsFarewell(run.message)) return coworkAsFarewell(polished);
      return coworkAsksChatMessage(run.message) ? coworkAsChatMessage(polished, userContext?.fullName ?? null) : polished;
    })();
    const finished = await client.rpc('cowork_finish_run', {
      p_run_id: run.id, p_token: run.lease_token, p_status: 'completed',
      p_payload: { ...answer, telemetry },
    });
    if (finished.error) throw finished.error;
    if (finished.data === true && pendingMemory) await saveCoworkThreadMemory(client, scope, run, pendingMemory);
    // An approved task goes on by itself to its next step, unless this answer asks the person something: then it waits, and
    // their answer goes on with the task (coworkTaskReplyContinues).
    if (finished.data === true && activeTask?.graph && !answer.question && !answer.choices) {
      const next = coworkTaskNextNode(activeTask.graph);
      if (next) {
        const child = await client.from('cowork_runs').select('id').eq('parent_run_id', run.id)
          .eq('user_id', scope.userId).eq('organization_id', scope.organizationId).limit(1).maybeSingle();
        if (!child.error && !child.data) await admitCoworkContinuation(client, scope, run.id, coworkContinueTask(next.label));
      }
    }
    return { claimed: true, processed: finished.data === true ? 1 : 0 };
  } catch (error) {
    if (error instanceof CoworkSpecialistsDeferred) return { claimed: true, processed: 1 };
    console.warn('[cowork] run failed', { runId: run.id, reason: coworkFailureCategory(error) });
    await judgeTurn?.finish(null).catch(() => undefined);
    // Cancellation invalidates the lease; terminal writes cannot revive it.
    const failed = await client.rpc('cowork_finish_run', {
      p_run_id: run.id, p_token: run.lease_token, p_status: 'failed',
      // The category lets the page offer what helps: at the conversation's limit, a new conversation instead of «Reintentar» (COW-14).
      p_payload: { message: coworkFailureMessage(error), category: coworkFailureCategory(error) },
    });
    if (failed.error) throw failed.error;
    return { claimed: true, processed: 0 };
  } finally {
    clearInterval(interval);
    clearTimeout(deadline);
  }
}
