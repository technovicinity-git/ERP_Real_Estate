// @nexus/module-hr-payroll — HR & Payroll (hr_payroll)
import { fileURLToPath } from 'node:url';

export { manifest } from './manifest.js';

/** This module's migrations; run only while the module is (or was) enabled (P2-03). */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
