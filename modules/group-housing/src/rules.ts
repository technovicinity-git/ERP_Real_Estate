// Pure group-housing rules (no I/O): land unit plans and land status from its unit counts.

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
