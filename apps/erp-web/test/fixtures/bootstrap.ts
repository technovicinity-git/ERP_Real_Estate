// /meta/bootstrap answer for tests and the mocked E2E API (P2-11): the demo menu (the same groups
// the module manifests ship) plus entities the user may open.
import type { MetaBootstrapResponse, MetaEntitySummary } from '@nexus/contracts';

import { SHELL_FIXTURE } from '../../src/features/shell/fixtures';

export function bootstrapFixture(
  overrides: Partial<MetaBootstrapResponse> = {},
  entities: MetaEntitySummary[] = [],
): MetaBootstrapResponse {
  return {
    version: 'v-test',
    packageVersion: null,
    menu: SHELL_FIXTURE.menu,
    entities,
    featureFlags: {},
    modules: [],
    translations: {},
    ...overrides,
  };
}
