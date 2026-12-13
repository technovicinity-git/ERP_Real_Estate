// Salary structures and employees' salaries (P7-04, feature hr_payroll.payroll;
// 08-MODULES/hr-payroll.md "Payroll"):
//   - components (earning/deduction, role, calculation, formula) and structures listing them; a
//     structure line may override the component's calculation, value and formula (blank = the
//     component's); a structure is checked when saved (salary-rules.ts checkStructure);
//   - "Add standard salary structure": the Bangladesh components and structure STD
//     (bdStandardComponents) for a company that doesn't have them;
//   - an employee's salary (series `SAL`): structure, gross and effective date; its breakdown is
//     worked out when saved (earnings must add up to the gross) and again on approval
//     (`hr.salary.approve`, never by the requester, workflow `hr_employee_salary`). Approval
//     makes it the employee's pay from its effective date (the employee's gross follows); a later
//     salary supersedes it, nothing is edited after approval;
//   - an approved increment (lifecycle event) creates the next salary from the current one's
//     structure with the new gross, approved with the event; without a salary on record only the
//     employee's gross changes (as before). The employee's gross is not edited by hand once a
//     salary is on record.
import { Decimal, todayIn } from '@nexus/contracts';
import { ExprSchema } from '@nexus/core-metadata';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, lte, ne } from 'drizzle-orm';

import { HR_DOC_TYPES, type NumberIssuer } from './employee-service.js';
import {
  bdStandardComponents,
  checkStructure,
  computeSalary,
  type SalaryCalc,
  SalaryError,
  type SalaryLineTerms,
} from './salary-rules.js';
import {
  hrEmployeeEvents,
  hrEmployees,
  hrEmployeeSalaries,
  hrEmployeeSalaryLines,
  hrSalaryComponents,
  hrSalaryStructureLines,
  hrSalaryStructures,
} from './schema.js';
import {
  audit,
  companyOf,
  type EntityHookContext,
  fieldError,
  notFound,
  rule,
  str,
  type TransitionHookContext,
  valueOf,
} from './shared.js';

export const SALARY_ENTITIES = {
  component: 'hr_payroll.salary_component',
  structure: 'hr_payroll.salary_structure',
  structureLine: 'hr_payroll.salary_structure_line',
  salary: 'hr_payroll.employee_salary',
  salaryLine: 'hr_payroll.employee_salary_line',
} as const;
export const SALARY_SETTINGS = { basicPercent: 'hr_payroll.payroll.basic_percent' } as const;

/** Fields the service keeps on an employee's salary. */
export const SALARY_SYSTEM_FIELDS = [
  'status',
  'earnings',
  'deductions',
  'net',
  'source',
  'event_id',
  'approved_on',
  'cancelled_on',
  'cancel_reason',
];

type Salary = typeof hrEmployeeSalaries.$inferSelect;
type Employee = typeof hrEmployees.$inferSelect;

/** A form may send read-only money as 0 / "0.00" on create. */
const zero = (v: unknown) =>
  (typeof v === 'number' || typeof v === 'string') && new Decimal(v || 0).isZero();

export class SalaryService {
  constructor(
    private readonly deps: {
      numbering?: NumberIssuer;
      settings?: (tenantId: string) => Promise<Record<string, unknown>>;
    } = {},
  ) {}

  // ------------------------------------------------------------------ structures

  /** A structure's lines as calculation terms (line override, else the component's). */
  async structureTerms(repo: RepoContext, structureId: string): Promise<SalaryLineTerms[]> {
    const rows = await repo.tx
      .select({ line: hrSalaryStructureLines, c: hrSalaryComponents })
      .from(hrSalaryStructureLines)
      .innerJoin(hrSalaryComponents, eq(hrSalaryComponents.id, hrSalaryStructureLines.componentId))
      .where(
        and(
          eq(hrSalaryStructureLines.structureId, structureId),
          isNull(hrSalaryStructureLines.deletedAt),
        ),
      )
      .orderBy(asc(hrSalaryStructureLines.createdAt));
    return rows.map(({ line, c }) => ({
      componentId: c.id,
      code: c.code,
      name: c.name,
      nameBn: c.nameBn,
      kind: c.kind as 'earning' | 'deduction',
      role: c.role,
      calc: (line.calc ?? c.calc) as SalaryCalc,
      value: line.value ?? c.value,
      formula: line.calc ? line.formula : c.formula,
      inGross: c.inGross,
      taxable: c.taxable,
      sortOrder: line.sortOrder ?? c.sortOrder,
    }));
  }

  /** After a structure is saved: its lines are checked together. */
  async checkStructureLines(repo: RepoContext, structureId: string) {
    const terms = await this.structureTerms(repo, structureId);
    const problem = checkStructure(terms)[0];
    if (problem)
      throw rule(
        problem.code,
        problem.message,
        problem.index === null ? 'lines' : `lines[${problem.index}].component_id`,
      );
  }

  /** Components in use keep their kind and role and aren't deleted. */
  async componentInUse(repo: RepoContext, id: string) {
    const [line] = await repo.tx
      .select({ id: hrSalaryStructureLines.id })
      .from(hrSalaryStructureLines)
      .where(
        and(eq(hrSalaryStructureLines.componentId, id), isNull(hrSalaryStructureLines.deletedAt)),
      )
      .limit(1);
    if (line) return true;
    const [paid] = await repo.tx
      .select({ id: hrEmployeeSalaryLines.id })
      .from(hrEmployeeSalaryLines)
      .where(eq(hrEmployeeSalaryLines.componentId, id))
      .limit(1);
    return Boolean(paid);
  }

  /** A component's own terms (formula required for "formula", percentages up to 100). */
  checkComponent(ctx: EntityHookContext) {
    const calc = valueOf(ctx, 'calc');
    const value = valueOf(ctx, 'value');
    if (
      (calc === 'pct_basic' || calc === 'pct_gross') &&
      new Decimal(typeof value === 'number' || typeof value === 'string' ? value : 0).gt(100)
    )
      throw fieldError('value', 'percent_range', 'A percentage from 0 to 100');
    if (calc === 'formula') {
      // Which variables it may read depends on the structure: checked there.
      const formula = valueOf(ctx, 'formula');
      if (formula === null || formula === undefined || !ExprSchema.safeParse(formula).success)
        throw fieldError('formula', 'invalid_formula', 'Enter a valid formula');
    }
    if (valueOf(ctx, 'role') === 'basic' && valueOf(ctx, 'kind') === 'deduction')
      throw fieldError('kind', 'basic_kind', 'Basic is an earning');
  }

  // ------------------------------------------------------------------ employees' salaries

  private async employee(repo: RepoContext, id: string): Promise<Employee> {
    const [e] = await repo.tx
      .select()
      .from(hrEmployees)
      .where(and(eq(hrEmployees.id, id), isNull(hrEmployees.deletedAt)));
    if (!e) throw notFound('Employee');
    return e;
  }

  /** Draft rules of an employee's salary. */
  async checkSalary(ctx: EntityHookContext) {
    const system = ctx.previous
      ? ctx.changed.find((k) => SALARY_SYSTEM_FIELDS.includes(k))
      : SALARY_SYSTEM_FIELDS.find(
          (k) =>
            k !== 'status' &&
            ctx.record[k] !== undefined &&
            ctx.record[k] !== null &&
            !(['earnings', 'deductions', 'net'].includes(k) && zero(ctx.record[k])) &&
            !(k === 'source' && ctx.record[k] === 'manual'),
        );
    if (system) throw fieldError(system, 'read_only', 'Worked out by the system');
    if (ctx.previous && ctx.previous['status'] !== 'draft')
      throw rule('salary_not_draft', 'Only a draft salary is changed: approve a new one instead');
    const employeeId = str(valueOf(ctx, 'employee_id'));
    const from = str(valueOf(ctx, 'effective_from'));
    const structureId = str(valueOf(ctx, 'structure_id'));
    if (!employeeId || !from) return;
    const emp = await this.employee(ctx.repo, employeeId);
    if (emp.status !== 'active')
      throw rule('employee_separated', `${emp.code} ${emp.fullName} has left`, 'employee_id');
    if (from < emp.joiningDate)
      throw fieldError('effective_from', 'before_joining', 'On or after the joining date');
    if (structureId) {
      const [s] = await ctx.repo.tx
        .select({ active: hrSalaryStructures.active })
        .from(hrSalaryStructures)
        .where(and(eq(hrSalaryStructures.id, structureId), isNull(hrSalaryStructures.deletedAt)));
      if (!s) throw fieldError('structure_id', 'not_found', 'Choose a salary structure');
      if (!s.active) throw fieldError('structure_id', 'inactive', 'This structure is not in use');
    }
  }

  beforeDeleteSalary(ctx: EntityHookContext) {
    if (ctx.previous?.['status'] !== 'draft')
      throw rule('salary_not_draft', 'Only a draft salary is deleted');
  }

  /** The breakdown of a salary, written over its lines (after a save; again on approval). */
  async recompute(repo: RepoContext, s: Salary) {
    const emp = await this.employee(repo, s.employeeId);
    let result;
    try {
      result = computeSalary(s.gross, await this.structureTerms(repo, s.structureId), {
        pfMember: emp.pfMember,
      });
    } catch (e) {
      if (e instanceof SalaryError)
        throw rule(
          e.problem.code,
          e.problem.message,
          e.problem.code === 'earnings_not_gross' ? 'gross' : 'structure_id',
        );
      throw e;
    }
    await repo.tx.delete(hrEmployeeSalaryLines).where(eq(hrEmployeeSalaryLines.salaryId, s.id));
    for (const l of result.lines)
      await repo.tx.insert(hrEmployeeSalaryLines).values({
        id: newId(),
        tenantId: repo.tenantId,
        companyId: s.companyId,
        createdBy: repo.userId,
        updatedBy: repo.userId,
        salaryId: s.id,
        componentId: l.componentId,
        code: l.code,
        name: l.name,
        nameBn: l.nameBn,
        kind: l.kind,
        role: l.role,
        calc: l.calc,
        amount: l.amount,
        sortOrder: l.sortOrder,
      });
    await repo.tx
      .update(hrEmployeeSalaries)
      .set({ earnings: result.earnings, deductions: result.deductions, net: result.net })
      .where(eq(hrEmployeeSalaries.id, s.id));
    return result;
  }

  private async salary(repo: RepoContext, id: string, lock = false): Promise<Salary> {
    const q = repo.tx
      .select()
      .from(hrEmployeeSalaries)
      .where(and(eq(hrEmployeeSalaries.id, id), isNull(hrEmployeeSalaries.deletedAt)));
    const [s] = lock ? await q.for('update') : await q;
    if (!s) throw notFound('Salary');
    return s;
  }

  async afterSaveSalary(repo: RepoContext, id: string) {
    await this.recompute(repo, await this.salary(repo, id));
  }

  /** The latest approved salary effective on a date. */
  async current(repo: RepoContext, employeeId: string, date = todayIn()) {
    const [s] = await repo.tx
      .select()
      .from(hrEmployeeSalaries)
      .where(
        and(
          eq(hrEmployeeSalaries.employeeId, employeeId),
          eq(hrEmployeeSalaries.status, 'approved'),
          isNull(hrEmployeeSalaries.deletedAt),
          lte(hrEmployeeSalaries.effectiveFrom, date),
        ),
      )
      .orderBy(desc(hrEmployeeSalaries.effectiveFrom))
      .limit(1);
    return s ?? null;
  }

  private async latestApproved(repo: RepoContext, employeeId: string, exceptId: string | null) {
    const [s] = await repo.tx
      .select()
      .from(hrEmployeeSalaries)
      .where(
        and(
          eq(hrEmployeeSalaries.employeeId, employeeId),
          eq(hrEmployeeSalaries.status, 'approved'),
          isNull(hrEmployeeSalaries.deletedAt),
          ...(exceptId ? [ne(hrEmployeeSalaries.id, exceptId)] : []),
        ),
      )
      .orderBy(desc(hrEmployeeSalaries.effectiveFrom))
      .limit(1);
    return s ?? null;
  }

  /** Approval makes the salary effective; the employee's gross follows. */
  private async activate(repo: RepoContext, s: Salary) {
    const latest = await this.latestApproved(repo, s.employeeId, s.id);
    if (latest && latest.effectiveFrom >= s.effectiveFrom)
      throw rule(
        'effective_before_current',
        `${latest.docNo ?? 'A salary'} is effective from ${latest.effectiveFrom}: a new salary starts after it`,
        'effective_from',
      );
    const result = await this.recompute(repo, s);
    const emp = await this.employee(repo, s.employeeId);
    await repo.tx
      .update(hrEmployees)
      .set({
        grossSalary: s.gross,
        updatedAt: new Date(),
        updatedBy: repo.userId,
        version: emp.version + 1,
      })
      .where(eq(hrEmployees.id, emp.id));
    await audit(
      repo,
      'update',
      'hr_payroll.employee',
      emp.id,
      { grossSalary: s.gross, salary: s.docNo },
      { grossSalary: emp.grossSalary },
    );
    return result;
  }

  /** Approved (workflow `hr_employee_salary`). */
  async onApprove(ctx: TransitionHookContext) {
    const s = await this.salary(ctx.repo, ctx.recordId, true);
    if (s.approvedOn)
      throw rule('already_approved', `${s.docNo ?? 'The salary'} is approved already`);
    await this.activate(ctx.repo, s);
    await ctx.repo.tx
      .update(hrEmployeeSalaries)
      .set({ approvedOn: todayIn() })
      .where(eq(hrEmployeeSalaries.id, s.id));
  }

  /** Cancelled before approval (a reason). */
  async onCancel(ctx: TransitionHookContext) {
    const s = await this.salary(ctx.repo, ctx.recordId, true);
    if (s.approvedOn) throw rule('already_approved', 'An approved salary stays: approve a new one');
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why it is cancelled');
    await ctx.repo.tx
      .update(hrEmployeeSalaries)
      .set({ cancelledOn: todayIn(), cancelReason: reason })
      .where(eq(hrEmployeeSalaries.id, s.id));
  }

  /**
   * After an increment event is applied: the next salary from the current one's structure with
   * the new gross, effective from the event's date and approved with it.
   */
  async applyIncrement(repo: RepoContext, eventId: string) {
    const [ev] = await repo.tx
      .select()
      .from(hrEmployeeEvents)
      .where(eq(hrEmployeeEvents.id, eventId));
    if (!ev || ev.eventType !== 'increment' || !ev.newGross) return null;
    const base = await this.latestApproved(repo, ev.employeeId, null);
    if (!base) return null;
    const id = newId();
    const docNo = this.deps.numbering
      ? (
          await this.deps.numbering.next(repo.tx, {
            companyId: companyOf(repo),
            docType: HR_DOC_TYPES.salary,
            date: ev.effectiveDate,
          })
        ).number
      : null;
    await repo.tx.insert(hrEmployeeSalaries).values({
      id,
      tenantId: repo.tenantId,
      companyId: companyOf(repo),
      createdBy: repo.userId,
      updatedBy: repo.userId,
      docNo,
      employeeId: ev.employeeId,
      structureId: base.structureId,
      gross: ev.newGross,
      effectiveFrom: ev.effectiveDate,
      source: 'increment',
      eventId: ev.id,
      note: ev.docNo ? `Increment ${ev.docNo}` : 'Increment',
      status: 'approved',
      approvedOn: todayIn(),
    });
    const s = await this.salary(repo, id, true);
    await this.activate(repo, s);
    await audit(repo, 'create', SALARY_ENTITIES.salary, id, {
      docNo,
      gross: ev.newGross,
      effectiveFrom: ev.effectiveDate,
      event: ev.docNo,
    });
    return id;
  }

  /** Whether the employee's pay comes from an approved salary (gross not edited by hand). */
  async hasSalary(repo: RepoContext, employeeId: string) {
    return Boolean(await this.latestApproved(repo, employeeId, null));
  }

  /** The employee's salary card: the current breakdown and every salary on record. */
  async employeeSalaries(repo: RepoContext, employeeId: string) {
    const emp = await this.employee(repo, employeeId);
    const rows = await repo.tx
      .select({ s: hrEmployeeSalaries, structure: hrSalaryStructures.name })
      .from(hrEmployeeSalaries)
      .innerJoin(hrSalaryStructures, eq(hrSalaryStructures.id, hrEmployeeSalaries.structureId))
      .where(and(eq(hrEmployeeSalaries.employeeId, emp.id), isNull(hrEmployeeSalaries.deletedAt)))
      .orderBy(desc(hrEmployeeSalaries.effectiveFrom), desc(hrEmployeeSalaries.createdAt));
    const current = await this.current(repo, emp.id);
    const lines = current
      ? await repo.tx
          .select()
          .from(hrEmployeeSalaryLines)
          .where(eq(hrEmployeeSalaryLines.salaryId, current.id))
          .orderBy(asc(hrEmployeeSalaryLines.sortOrder))
      : [];
    return {
      employee: { id: emp.id, code: emp.code, name: emp.fullName, pfMember: emp.pfMember },
      current: current
        ? {
            id: current.id,
            docNo: current.docNo,
            effectiveFrom: current.effectiveFrom,
            gross: current.gross,
            earnings: current.earnings,
            deductions: current.deductions,
            net: current.net,
            lines: lines.map((l) => ({
              code: l.code,
              name: l.name,
              nameBn: l.nameBn,
              kind: l.kind as 'earning' | 'deduction',
              role: l.role,
              calc: l.calc as SalaryCalc,
              amount: l.amount,
            })),
          }
        : null,
      history: rows.map(({ s, structure }) => ({
        id: s.id,
        docNo: s.docNo,
        effectiveFrom: s.effectiveFrom,
        gross: s.gross,
        net: s.net,
        structure,
        status: s.status as 'draft' | 'pending_approval' | 'approved' | 'cancelled',
        source: s.source as 'manual' | 'increment',
        current: s.id === current?.id,
      })),
    };
  }

  // ------------------------------------------------------------------ set-up

  /** Adds the standard Bangladesh components (by code) and structure STD when missing. */
  async loadStandard(repo: RepoContext) {
    const companyId = companyOf(repo);
    const setting = (await this.deps.settings?.(repo.tenantId))?.[SALARY_SETTINGS.basicPercent];
    const basicPercent =
      typeof setting === 'number' && setting >= 50 && setting <= 60 ? setting : 60;
    const template = bdStandardComponents(basicPercent);
    const have = await repo.tx
      .select()
      .from(hrSalaryComponents)
      .where(
        and(
          eq(hrSalaryComponents.companyId, companyId),
          inArray(
            hrSalaryComponents.code,
            template.map((c) => c.code),
          ),
          isNull(hrSalaryComponents.deletedAt),
        ),
      );
    const byCode = new Map(have.map((c) => [c.code, c.id]));
    const added: string[] = [];
    for (const c of template) {
      if (byCode.has(c.code)) continue;
      const id = newId();
      await repo.tx.insert(hrSalaryComponents).values({
        id,
        tenantId: repo.tenantId,
        companyId,
        createdBy: repo.userId,
        updatedBy: repo.userId,
        ...c,
      });
      await audit(repo, 'create', SALARY_ENTITIES.component, id, { code: c.code, name: c.name });
      byCode.set(c.code, id);
      added.push(c.code);
    }
    const [exists] = await repo.tx
      .select({ id: hrSalaryStructures.id })
      .from(hrSalaryStructures)
      .where(
        and(
          eq(hrSalaryStructures.companyId, companyId),
          eq(hrSalaryStructures.code, 'STD'),
          isNull(hrSalaryStructures.deletedAt),
        ),
      );
    let structureId: string | null = null;
    if (!exists) {
      structureId = newId();
      await repo.tx.insert(hrSalaryStructures).values({
        id: structureId,
        tenantId: repo.tenantId,
        companyId,
        createdBy: repo.userId,
        updatedBy: repo.userId,
        code: 'STD',
        name: 'Standard (Bangladesh)',
        nameBn: 'প্রমিত (বাংলাদেশ)',
        description: `Basic ${basicPercent}% of gross, house rent 50% and medical 10% of basic, conveyance the rest; overtime, PF, absence, income tax and loan.`,
      });
      for (const c of template)
        await repo.tx.insert(hrSalaryStructureLines).values({
          id: newId(),
          tenantId: repo.tenantId,
          companyId,
          createdBy: repo.userId,
          updatedBy: repo.userId,
          structureId,
          componentId: byCode.get(c.code)!,
        });
      await this.checkStructureLines(repo, structureId);
      await audit(repo, 'create', SALARY_ENTITIES.structure, structureId, { code: 'STD' });
    }
    return {
      componentsAdded: added,
      structureCreated: structureId !== null,
      structureId: structureId ?? exists!.id,
    };
  }

  /** The breakdown a structure gives a gross (no record written): the structure form's preview. */
  async preview(
    repo: RepoContext,
    input: { structureId: string; gross: string; pfMember: boolean },
  ) {
    try {
      return computeSalary(input.gross, await this.structureTerms(repo, input.structureId), {
        pfMember: input.pfMember,
      });
    } catch (e) {
      if (e instanceof SalaryError) throw rule(e.problem.code, e.problem.message, 'gross');
      throw e;
    }
  }
}
