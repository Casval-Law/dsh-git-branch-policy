// Host half of the dsh-git-branch-policy bundle.
// Spawns the Rust sidecar, registers the `git_branch_policy` agent tool and the
// /api/dsh-git-branch-policy HTTP routes that the settings panel calls.

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { createCoreClient } from './src/core-client.js';
import { createService } from './src/service.js';
import { registerTool } from './src/tool.js';
import { registerRoutes } from './src/api.js';
import { registerCommand } from './src/command.js';
import { buildAssistantContent } from './src/assistant.js';
import { createDshAdapter } from './src/dsh-adapter.js';
import { createHostI18n } from './src/i18n.js';
import { guardServiceOperations } from './src/coexist.js';

export const inject = ['tools', 'webServer', 'commands'];

export function apply(ctx) {
  const here = dirname(fileURLToPath(import.meta.url));
  const exeName =
    process.platform === 'win32'
      ? 'dsh-git-branch-policy-core.exe'
      : 'dsh-git-branch-policy-core';
  const exePath = join(here, 'bin', exeName);

  const adapter = createDshAdapter(ctx);
  let defaultCwd = process.cwd();
  const dd = adapter.defaultDirectory();
  if (dd) defaultCwd = dd;

  const i18n = createHostI18n(adapter);
  const client = createCoreClient(exePath);
  const service = guardServiceOperations(createService({ client, adapter, defaultCwd, i18n }), () => adapter.legacyConflict());

  adapter.effect(() => registerTool(adapter, service, i18n));
  adapter.effect(() => registerRoutes(adapter, service));
  adapter.effect(() => registerCommand(adapter, service, i18n));

  // Branch handling is task-driven: the assistant plans with
  // `git_branch_policy action=task-plan` after the user states a task. There is
  // deliberately no filesystem watcher and no automatic branch creation.

  // Assistant context: generic skills + a static prompt pointer. All content is
  // generic (no personal config); the adapter treats absent optional services
  // as no-ops so the plugin still loads where they are unavailable.
  const assistantContent = buildAssistantContent(i18n.lang());
  adapter.effect(() => adapter.registerSkills([assistantContent.branchModelSkill, assistantContent.setupSkill]));
  adapter.effect(() =>
    adapter.addPromptSection({ name: 'git-branch-policy', order: 500, text: assistantContent.promptSectionText })
  );
  adapter.effect(() => () => {
    try {
      client.close();
    } catch {
      /* ignore */
    }
  });
}
