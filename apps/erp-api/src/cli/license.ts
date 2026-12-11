// The module selection for the CLIs (db:migrate, meta:apply): the installed license
// (LICENSE_STATE_DIR); dev mode (everything) without one outside production (P3-05).
import { licensedModulesForTool } from '@nexus/engine';

export function cliModules() {
  return licensedModulesForTool({
    stateDir: process.env['LICENSE_STATE_DIR'] ?? './data/license',
    production: process.env['NODE_ENV'] === 'production',
  });
}
