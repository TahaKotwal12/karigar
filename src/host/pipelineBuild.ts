/**
 * Builds what a pipeline run needs from the user's settings: a model for each role, the
 * tools with their approval cards, checkpoints, the budget and the test command.
 * Nothing is built until a run starts, so a setup problem can be fixed and tried again.
 */
import { ContextManager } from '../core/agent/context';
import { UsageMeter } from '../core/agent/usage';
import { ROLES, type Role } from '../core/config';
import { PipelineSetupError } from '../core/errors';
import { createPlanner, createPlannerSession } from '../core/pipeline/planner';
import type { RoleDeps } from '../core/pipeline/roleRunner';
import { loadRoles } from '../core/pipeline/roles';
import { diffSince } from '../core/pipeline/reviewDiff';
import { readTestCommand } from '../core/pipeline/testCommand';
import { detectTestCommand } from '../core/pipeline/verify';
import { createToolRegistry } from '../core/tools';
import type { AgentEvent } from '../core/types';
import { ChatApproval } from './approval';
import { bundledPdf } from './pdfLoader';
import type { BuildPipeline, PipelineOptions } from './pipelineController';
import type { SessionDeps } from './sessionAgent';
import { SetupProblem, type SessionSetup } from './sessionSetup';

const roleKey = (base: string): Role =>
  (ROLES as readonly string[]).includes(base) ? (base as Role) : 'default';

/** A setup problem in the words the person should read. */
const explain = (error: unknown): unknown =>
  error instanceof SetupProblem
    ? new PipelineSetupError(`${error.problem.text} ${error.problem.fix}`)
    : error;

export function createPipelineHost(deps: SessionDeps, setup: SessionSetup) {
  const approvalFor = (emit: (event: AgentEvent) => void) =>
    new ChatApproval({
      settings: () => {
        const { autoApproveWrites, autoApproveSafeCommands } = setup.config().safety;
        return { writes: autoApproveWrites, safeCommands: autoApproveSafeCommands };
      },
      emit,
      viewer: deps.viewer,
      log: deps.log,
    });

  const build: BuildPipeline = async ({ store, gates, onEvent, resumed }) => {
    let created: ChatApproval | undefined;
    try {
      const config = setup.config();
      const { main, summarizer, profile, baseUrl } = await setup.models(config);
      const root = await setup.workspace();
      await setup.learnKeys(config);
      const shadow = setup.shadow(root);
      const meter = new UsageMeter();
      // Roles run one after another, so the model of the role that is running prices
      // its usage (a role on another model costs something else).
      const pricing: { provider: typeof main.provider; model: string } = {
        provider: main.provider,
        model: main.model,
      };
      // Every event passes here, so the totals count what all roles used.
      const tap = (event: AgentEvent) => {
        if (event.type === 'usage') {
          meter.add(event.usage, pricing.provider.capabilities(pricing.model));
        }
        onEvent(event);
      };
      const approval = approvalFor(tap);
      created = approval;
      const session: RoleDeps['session'] = {
        ...main,
        // Not told means not trusted (the project's rules files are not read then).
        trusted: () => deps.trusted?.() ?? false,
        ...(baseUrl && { baseUrl }),
        ...(profile?.toolStrategy && { toolStrategy: profile.toolStrategy }),
        ...(profile?.temperature !== undefined && { temperature: profile.temperature }),
        ...(profile?.maxOutput !== undefined && { maxOutput: profile.maxOutput }),
        context: new ContextManager({
          caps: (model) => pricing.provider.capabilities(model),
          summarizer,
        }),
        registry: createToolRegistry(),
        tools: {
          fs: deps.fs,
          root,
          platform: deps.platform,
          approval,
          onAutoRun: () => approval.noteAutoRun(),
          // One for the whole run: a role must not forget that another changed a script.
          // After a resume that memory is gone, so assume the worst and ask.
          session: { sensitiveWritten: resumed === true },
          testGlobs: config.safety.testPathGlobs,
          terminal: deps.terminal,
          pdf: bundledPdf,
          // Read each time: the setting or an "always allow" may change mid-run.
          commands: {
            get autoApproveSafe() {
              return approval.autoApproveSafeCommands();
            },
            timeoutSec: config.safety.commandTimeoutSec,
          },
        },
      };

      const loaded = await loadRoles({
        fs: deps.fs,
        root,
        // Not told means not trusted: custom roles are only read when the host says so.
        trusted: deps.trusted?.() ?? false,
        ...(deps.platform && { platform: deps.platform }),
      });
      for (const problem of loaded.problems)
        onEvent({ type: 'warning', message: problem });
      // Connected now, because choosing a model for a role cannot wait.
      const models = new Map<Role, Awaited<ReturnType<SessionSetup['modelFor']>>>();
      for (const profile of Object.values(loaded.roles)) {
        const key = roleKey(profile.base);
        if (!models.has(key)) models.set(key, await setup.modelFor(config, key));
      }
      const plannerModel = await setup.modelFor(config, 'planner');
      const forPlanner = (event: AgentEvent) => {
        pricing.provider = plannerModel?.provider ?? main.provider;
        pricing.model = plannerModel?.model ?? main.model;
        tap(event);
      };

      const snapshots: string[] = [];
      const checkpoints = {
        async snapshot(label: string, signal?: AbortSignal) {
          const result = await shadow.snapshot(label, signal);
          if (result.id) snapshots.push(result.id);
          return result;
        },
      };
      const found = readTestCommand(deps.settings);
      if (found.problem) onEvent({ type: 'warning', message: found.problem });

      return {
        approvals: approval,
        deps: {
          store,
          gates,
          planner: createPlanner(
            createPlannerSession({ ...session, ...plannerModel, onEvent: forPlanner }),
          ),
          roles: loaded.roles,
          roleDeps: (emit: (event: AgentEvent) => void): RoleDeps => ({
            session,
            onEvent: emit,
            modelFor: (role) => {
              const choice = models.get(roleKey(role.base));
              pricing.provider = choice?.provider ?? main.provider;
              pricing.model = choice?.model ?? main.model;
              return choice;
            },
          }),
          findTestCommand: async () =>
            (await detectTestCommand(deps.fs, root, found.command))?.command,
          maxRetries: config.budget.maxRetriesPerTask,
          budget: {
            maxTokens: config.budget.maxTokensPerRun,
            maxCostUsd: config.budget.maxCostUsdPerRun,
          },
          spent: () => ({
            tokens: meter.total.in + meter.total.out,
            costUsd: meter.snapshot().spentUsd,
          }),
          checkpoints,
          restore: async (id: string, signal?: AbortSignal) => {
            await shadow.restore(id, { approval, ...(signal && { signal }) });
          },
          // The run's start checkpoint is the baseline, also after a resume.
          diffOf: (since?: string) =>
            diffSince(shadow, setup.redact, since ?? snapshots[0]),
          testGlobs: config.safety.testPathGlobs,
          timeoutSec: config.safety.commandTimeoutSec,
          onEvent: tap,
          redact: setup.redact,
          models: {
            default: main.model,
            ...(plannerModel && { planner: plannerModel.model }),
            ...Object.fromEntries(
              [...models].flatMap(([role, choice]) =>
                choice?.model ? [[role, choice.model]] : [],
              ),
            ),
          },
        },
      };
    } catch (error) {
      created?.dispose(); // nobody else holds it when the build fails
      throw explain(error);
    }
  };

  /** The Restore button: puts the project back, asking first through an approval card. */
  const restore: NonNullable<PipelineOptions['restore']> = async (id, context) => {
    const approval = approvalFor(context.onEvent);
    context.useApprovals(approval);
    try {
      await setup.learnKeys(setup.config());
      const root = await setup.workspace().catch((error: unknown) => {
        throw explain(error);
      });
      await setup.shadow(root).restore(id, { approval, signal: context.signal });
    } finally {
      approval.dispose();
    }
  };

  return { build, restore };
}
