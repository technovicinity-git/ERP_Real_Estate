// Coded components metadata forms may place by name (03 §6 "registered components"). Each is
// declared by its module's manifest (`components`) so Studio can offer and check it (P3-09).
import type { ComponentRegistry } from '@nexus/ui';

import { VoucherLines } from '../accounting/VoucherLines';
import { GroupBuilder } from '../group-housing/GroupBuilder';
import { LandUnits } from '../group-housing/LandUnits';
import { PortalAccessCard } from '../group-housing/Portal';
import { EmployeeHistory } from '../hr/EmployeeHistory';
import { LeaveBalances } from '../hr/LeaveBalances';
import { CountLoad } from '../inventory/CountLoad';
import { ItemStock } from '../inventory/ItemStock';
import { BillMatch } from '../purchase/BillMatch';
import { ComparativeStatement } from '../purchase/ComparativeStatement';
import { OrderReceiving } from '../purchase/OrderReceiving';
import { RequisitionOrdering } from '../purchase/RequisitionOrdering';
import { RunningBillMeasure } from '../purchase/RunningBillMeasure';
import { WorkOrderProgress } from '../purchase/WorkOrderProgress';

export const COMPONENTS: ComponentRegistry = {
  'acc.VoucherLines': VoucherLines,
  'gh.LandUnits': LandUnits,
  'gh.GroupBuilder': GroupBuilder,
  'gh.PortalAccess': PortalAccessCard,
  'hr.EmployeeHistory': EmployeeHistory,
  'hr.LeaveBalances': LeaveBalances,
  'inv.CountLoad': CountLoad,
  'inv.ItemStock': ItemStock,
  'pur.BillMatch': BillMatch,
  'pur.ComparativeStatement': ComparativeStatement,
  'pur.OrderReceiving': OrderReceiving,
  'pur.RequisitionOrdering': RequisitionOrdering,
  'pur.RunningBillMeasure': RunningBillMeasure,
  'pur.WorkOrderProgress': WorkOrderProgress,
};
