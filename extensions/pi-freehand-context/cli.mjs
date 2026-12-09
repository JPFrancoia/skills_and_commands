import { existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function loadHost(host) {
  const dist = dirname(resolve(host));
  const load = path => import(pathToFileURL(join(dist, path)).href);
  const [sdk, mainModule, agentDir, files, initial, trust, trustContext, paths, args, theme, themeSchema, output, tui, builtins, http] = await Promise.all([
    import(pathToFileURL(resolve(host)).href), load('main.js'), load('cli/agent-dir-arg.js'),
    load('cli/file-processor.js'), load('cli/initial-message.js'), load('core/project-trust.js'),
    load('cli/project-trust.js'), load('utils/paths.js'), load('cli/args.js'), load('modes/interactive/theme/theme.js'),
    load('modes/interactive/theme/theme-schema.js'), load('core/output-guard.js'), load('../node_modules/@earendil-works/pi-tui/dist/index.js'), load('extensions/index.js'), load('core/http-dispatcher.js'),
  ]);
  return { sdk, ...mainModule, ...agentDir, ...files, ...initial, ...trust, ...trustContext, ...paths, ...args, ...theme, ...themeSchema, ...output, ...tui, ...builtins, ...http };
}

export function validateSessionFlags(sdk, args) {
  if (args.fork && (args.session || args.continue || args.resume || args.noSession))
    throw new Error('--fork cannot be combined with --session, --continue, --resume or --no-session');
  if (args.sessionId !== undefined) {
    if (args.session || args.continue || args.resume) throw new Error('--session-id cannot be combined with --session, --continue or --resume');
    sdk.SessionManager.inMemory(process.cwd(), { id: args.sessionId });
  }
}

export async function prepareInitialMessage(host, args, stdinContent) {
  const files = args.fileArgs.length ? await host.processFileArguments(args.fileArgs, { autoResizeImages: false }) : undefined;
  return host.buildInitialMessage({ parsed: args, fileText: files?.text, fileImages: files?.images, stdinContent });
}

export function makePromptEditable(pi) {
  pi.on('before_agent_start', event => {
    const options = event.systemPromptOptions;
    if (options.forceSystemPrompt === undefined) return;
    // Pi reapplies a forced prompt after context_with_system, bypassing transcript edits.
    options.customPrompt = options.forceSystemPrompt;
    delete options.forceSystemPrompt;
  });
}

export function createRuntimeFactory(host, args, startupCwd, startupSettings, appMode) {
  const { sdk } = host;
  const projectTrustByCwd = new Map();
  const paths = values => values?.map(value => host.isLocalPath(value) ? host.resolvePath(value, startupCwd) : value);
  const extensionPaths = paths(args.extensions);
  const skillPaths = paths(args.skills);
  const promptPaths = paths(args.promptTemplates);
  const themePaths = paths(args.themes);
  return async ({ cwd, agentDir, sessionManager, sessionStartEvent, projectTrustContext }) => {
    const trustStore = new sdk.ProjectTrustStore(agentDir);
    const cachedTrust = projectTrustByCwd.get(cwd);
    const hasResources = sdk.hasTrustRequiringProjectResources(cwd);
    const shouldResolve = args.projectTrustOverride === undefined && cachedTrust === undefined && hasResources;
    const trust = shouldResolve ? false : cachedTrust ?? args.projectTrustOverride ?? trustStore.get(cwd) ?? !hasResources;
    const projectTrustDiagnostics = [];
    // A normal settings save recomputes effective settings and discards applyOverrides().
    // Keep this policy on the public read boundary, including after reload and /settings.
    const settingsManager = new Proxy(sdk.SettingsManager.create(cwd, agentDir, { projectTrusted: trust }), {
      get(target, key) {
        if (key === 'getCompactionEnabled') return () => false;
        if (key === 'setCompactionEnabled') return () => {};
        if (key === 'getCompactionSettings') return model => ({ ...target.getCompactionSettings(model), enabled: false });
        if (key === 'getSettings') return () => {
          const settings = target.getSettings();
          return { ...settings, compaction: { ...settings.compaction, enabled: false } };
        };
        const value = target[key];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const services = await sdk.createAgentSessionServices({ cwd, agentDir, settingsManager, extensionFlagValues: args.unknownFlags,
      modelRuntimeSignal: AbortSignal.timeout(15_000),
      resourceLoaderReloadOptions: shouldResolve ? { resolveProjectTrust: async ({ extensionsResult }) => {
        const trusted = await host.resolveProjectTrusted({ cwd, trustStore, trustOverride: args.projectTrustOverride,
          defaultProjectTrust: startupSettings.getDefaultProjectTrust(), extensionsResult,
          projectTrustContext: projectTrustContext ?? host.createProjectTrustContext({ cwd, mode: appMode,
            settingsManager: startupSettings, hasUI: !sessionStartEvent && appMode === 'interactive' }),
          onExtensionError: message => projectTrustDiagnostics.push({ type: 'warning', message }) });
        projectTrustByCwd.set(cwd, trusted);
        return trusted;
      } } : undefined,
      resourceLoaderOptions: {
        packageCommandOutput: appMode === 'interactive' ? 'capture' : 'inherit',
        additionalExtensionPaths: extensionPaths, additionalSkillPaths: skillPaths,
        additionalPromptTemplatePaths: promptPaths, additionalThemePaths: themePaths,
        noExtensions: args.noExtensions, disabledBuiltinExtensions: args.noMcp ? ['mcp'] : undefined,
        noSkills: args.noSkills, noPromptTemplates: args.noPromptTemplates, noThemes: args.noThemes,
        noContextFiles: args.noContextFiles, systemPrompt: args.systemPrompt, appendSystemPrompt: args.appendSystemPrompt,
        extensionFactories: [...host.builtInExtensions, makePromptEditable],
      },
    });
    const diagnostics = [...projectTrustDiagnostics, ...services.diagnostics];
    for (const { path, error } of services.resourceLoader.getExtensions().errors) diagnostics.push({ type: 'error', message: `Failed to load extension "${path}": ${error}` });
    for (const { path, warning } of services.resourceLoader.getExtensions().warnings ?? []) diagnostics.push({ type: 'warning', message: `Extension package "${path}": ${warning}` });
    const modelRuntime = services.modelRuntime;
    const patterns = args.models ?? settingsManager.getEnabledModels();
    const scope = patterns?.length ? await sdk.resolveModelScopeWithDiagnostics(patterns, modelRuntime) : { scopedModels: [], diagnostics: [] };
    diagnostics.push(...scope.diagnostics);
    if (args.provider && !args.model) diagnostics.push({ type: 'error', message: '--provider requires --model' });
    let model, thinkingLevel = args.thinking;
    if (args.model) {
      const result = sdk.resolveCliModel({ cliProvider: args.provider, cliModel: args.model, cliThinking: args.thinking, inlineApiKey: Boolean(args.apiKey), modelRuntime });
      if (result.error) diagnostics.push({ type: 'error', message: result.error });
      if (result.warning) diagnostics.push({ type: 'warning', message: result.warning });
      model = result.model;
      thinkingLevel ??= result.thinkingLevel;
    }
    if (!model && scope.scopedModels.length && !sessionManager.buildSessionContext().messages.length) {
      const selected = scope.scopedModels.find(x => x.model.provider === settingsManager.getDefaultProvider() && x.model.id === settingsManager.getDefaultModel()) ?? scope.scopedModels[0];
      model = selected.model;
      thinkingLevel ??= selected.thinkingLevel;
    }
    if (args.apiKey) {
      if (!model) diagnostics.push({ type: 'error', message: '--api-key requires a model' });
      else await modelRuntime.setRuntimeApiKey(model.provider, args.apiKey);
    }
    const created = await sdk.createAgentSessionFromServices({ services, sessionManager, sessionStartEvent, model, thinkingLevel,
      scopedModels: scope.scopedModels, tools: args.tools, excludeTools: args.excludeTools,
      noTools: args.noTools ? 'all' : args.noBuiltinTools ? 'builtin' : undefined });
    if (created.session.model && thinkingLevel) created.session.setThinkingLevel(created.session.thinkingLevel);
    return { ...created, services, diagnostics };
  };
}

export async function main(hostPath, argv) {
  const host = await loadHost(hostPath);
  const { sdk } = host;
  const agentDirArg = host.applyAgentDirArg(argv);
  if (agentDirArg.kind === 'error') throw new Error(agentDirArg.message);
  argv = agentDirArg.args;
  // Native terminal resume commands start ordinary Pi, without this session's settings.
  host.takeProgramResumeToken();
  host.setThemeJsonValidator(host.validateThemeJson);
  if (['install', 'remove', 'list', 'update', 'config', 'mcp', 'auth'].includes(argv[0])) throw new Error(`The '${argv[0]}' command is not supported by this bootstrap`);
  const args = sdk.parseArgs(argv);
  for (const d of args.diagnostics) console.error(`${d.type}: ${d.message}`);
  if (args.diagnostics.some(d => d.type === 'error')) throw new Error('Invalid arguments');
  if (args.help || args.version || args.listModels !== undefined || args.export) return sdk.main(argv);
  if (args.offline || /^(1|true|yes)$/i.test(process.env.PI_OFFLINE ?? '')) { process.env.PI_OFFLINE = '1'; process.env.PI_SKIP_VERSION_CHECK = '1'; }
  if (args.mode === 'rpc' && args.fileArgs.length) throw new Error('@file arguments are not supported in RPC mode');
  validateSessionFlags(sdk, args);
  const cwd = process.cwd(), agentDir = sdk.getAgentDir();
  const bootstrap = sdk.SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  host.applyHttpProxySettings(bootstrap.getGlobalSettings().httpProxy);
  host.configureHttpDispatcher();
  const appMode = args.mode === 'rpc' ? 'rpc' : args.mode === 'json' ? 'json' : args.print || !process.stdin.isTTY || !process.stdout.isTTY ? 'print' : 'interactive';
  if (appMode !== 'interactive') host.takeOverStdout();
  try {
    const startupSettings = sdk.SettingsManager.create(cwd, agentDir);
    if (appMode === 'interactive' && args.useTheme !== undefined) startupSettings.applyOverrides({ theme: args.useTheme });
    const sessionDir = args.sessionDir ? host.normalizePath(args.sessionDir) : process.env.PI_CODING_AGENT_SESSION_DIR ? host.normalizePath(process.env.PI_CODING_AGENT_SESSION_DIR) : startupSettings.getSessionDir();
    const manager = await host.createSessionManager(args, cwd, sessionDir, startupSettings);
    if (!existsSync(manager.getCwd())) throw new Error(`Session working directory does not exist: ${manager.getCwd()}`);
    if (args.name !== undefined) {
      const name = host.normalizeSessionName(args.name);
      if (name === undefined) throw new Error('--name requires a non-empty value');
      manager.appendSessionInfo(name);
    }
    const autoTrustOnReloadCwd = args.projectTrustOverride === undefined && !sdk.hasTrustRequiringProjectResources(manager.getCwd()) ? manager.getCwd() : undefined;
    const runtime = await sdk.createAgentSessionRuntime(createRuntimeFactory(host, args, cwd, startupSettings, appMode), { cwd: manager.getCwd(), agentDir, sessionManager: manager });
    let modeOwnsRuntime = false;
    try {
      const diagnostics = runtime.takeUnreportedDiagnostics();
      if (appMode !== 'interactive') for (const d of diagnostics) console.error(`${d.type}: ${d.message}`);
      if (runtime.diagnostics.some(d => d.type === 'error')) {
        if (appMode === 'interactive') for (const d of diagnostics) console.error(`${d.type}: ${d.message}`);
        throw new Error('Session startup failed');
      }
      const settings = runtime.services.settingsManager;
      host.applyHttpProxySettings(settings.getGlobalSettings().httpProxy);
      host.configureHttpDispatcher(settings.getHttpIdleTimeoutMs());
      host.setCapabilityOverrides(settings.getTerminalCapabilityOverrides());
      host.initTheme(settings.getTheme(), appMode === 'interactive');
      if (appMode === 'rpc') { await sdk.runRpcMode(runtime); modeOwnsRuntime = true; return; }
      let stdinContent;
      if (!process.stdin.isTTY) {
        let input = '';
        for await (const chunk of process.stdin) input += chunk;
        stdinContent = input.trim() || undefined;
      }
      const { initialMessage, initialImages } = await prepareInitialMessage(host, args, stdinContent);
      if (appMode !== 'interactive') {
        process.exitCode = await sdk.runPrintMode(runtime, { mode: appMode === 'json' ? 'json' : 'text', initialMessage, initialImages, messages: args.messages });
        modeOwnsRuntime = true;
        return;
      }
      await new sdk.InteractiveMode(runtime, { startupDiagnostics: diagnostics, autoTrustOnReloadCwd, initialMessage, initialImages,
        initialMessages: args.messages, verbose: args.verbose, tuiMode: args.tuiMode, initialThemeSetting: args.useTheme,
      }).run();
      modeOwnsRuntime = true;
    } finally {
      if (!modeOwnsRuntime) await runtime.dispose();
      if (appMode !== 'interactive' || !modeOwnsRuntime) host.stopThemeWatcher();
    }
  } finally {
    if (appMode !== 'interactive') host.restoreStdout();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv[2], process.argv.slice(3)).catch(error => { console.error(`pi-freehand: ${error.message}`); process.exitCode = 1; });
}
