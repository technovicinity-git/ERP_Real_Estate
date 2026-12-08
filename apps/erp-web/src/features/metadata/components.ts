// Coded components metadata forms may place by name (03 §6 "registered components"). Each is
// declared by its module's manifest (`components`) so Studio can offer and check it (P3-09).
import type { ComponentRegistry } from '@nexus/ui';

import { VoucherLines } from '../accounting/VoucherLines';
import { GroupBuilder } from '../group-housing/GroupBuilder';
import { LandUnits } from '../group-housing/LandUnits';
import { PortalAccessCard } from '../group-housing/Portal';
import { ItemStock } from '../inventory/ItemStock';
import { ComparativeStatement } from '../purchase/ComparativeStatement';
import { RequisitionOrdering } from '../purchase/RequisitionOrdering';

export const COMPONENTS: ComponentRegistry = {
  'acc.VoucherLines': VoucherLines,
  'gh.LandUnits': LandUnits,
  'gh.GroupBuilder': GroupBuilder,
  'gh.PortalAccess': PortalAccessCard,
  'inv.ItemStock': ItemStock,
  'pur.ComparativeStatement': ComparativeStatement,
  'pur.RequisitionOrdering': RequisitionOrdering,
};
