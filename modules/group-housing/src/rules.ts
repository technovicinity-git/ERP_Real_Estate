// Pure group-housing rules (no I/O): land unit plans, land status from its unit counts and the
// money of a land unit sale (price, land cost matched to the sale) in Decimal.
import { Decimal } from '@nexus/contracts';

export interface PlannedUnit {
  seq: number;
  code: string;
  ownerType: 'company' | 'landowner';
}

/**
 * The units of a land: `<land code>/U-01` … numbered in order; the last `ownerUnits` are the
 * landowner's share (deal land), the rest the company's to sell.
 */
export function planLandUnits(landCode: string, total: number, ownerUnits: number): PlannedUnit[] {
  if (!Number.isInteger(total) || total < 1) throw new RangeError('total must be ≥ 1');
  if (!Number.isInteger(ownerUnits) || ownerUnits < 0 || ownerUnits >= total)
    throw new RangeError('ownerUnits must leave at least one company unit');
  const width = Math.max(2, String(total).length);
  return Array.from({ length: total }, (_, i) => ({
    seq: i + 1,
    code: `${landCode}/U-${String(i + 1).padStart(width, '0')}`,
    ownerType: i >= total - ownerUnits ? 'landowner' : 'company',
  }));
}

export type LandStatus = 'acquiring' | 'selling' | 'sold_out' | 'in_project' | 'closed';

/**
 * A land's status from its sale progress. In a project or closed it stays; otherwise
 * `sold_out` when every company unit is sold, `selling` once it has units, else `acquiring`.
 */
export function landStatusOf(
  current: LandStatus,
  counts: { companyUnits: number; sold: number },
): LandStatus {
  if (current === 'in_project' || current === 'closed') return current;
  if (counts.companyUnits <= 0) return 'acquiring';
  return counts.sold >= counts.companyUnits ? 'sold_out' : 'selling';
}

/** Sale progress of a land, 0–100 (sold / company units). */
export const saleProgress = (companyUnits: number, sold: number): number =>
  companyUnits > 0 ? Math.round((sold / companyUnits) * 100) : 0;

/** Price of a unit sale: unit price × units, to the paisa. */
export const unitSalePrice = (unitPrice: string, units: number): string =>
  new Decimal(unitPrice).times(units).toDecimalPlaces(2).toFixed(2);

/**
 * Land cost matched to a sale of `units` of a land (§3, earnings on sale): the land's cost
 * spread evenly over its company units; the sale that sells the last unit takes what is left,
 * so the whole cost is matched exactly once every unit is sold. Never below zero.
 */
export function landCostFor(input: {
  totalCost: string;
  allocated: string;
  companyUnits: number;
  soldBefore: number;
  units: number;
}): string {
  const total = new Decimal(input.totalCost);
  const left = total.minus(input.allocated);
  if (input.companyUnits <= 0 || total.lte(0) || left.lte(0)) return '0.00';
  if (input.soldBefore + input.units >= input.companyUnits) return left.toFixed(2);
  const share = total.times(input.units).dividedBy(input.companyUnits).toDecimalPlaces(2);
  return Decimal.min(share, left).toFixed(2);
}
