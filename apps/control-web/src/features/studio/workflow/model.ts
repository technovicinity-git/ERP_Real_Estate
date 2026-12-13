// Workflow designer model (P3-10): left-to-right auto layout of states (layers by distance from
// the initial state), adding/removing states and transitions, and the simulation (which
// transitions a record in a state may take, which approval steps apply, who approves) using
// the runtime's evaluator. Positions are layout only; the definition has none.
import { evaluateCondition, type WorkflowDefinitionInput } from '@nexus/core-metadata';

export type Workflow = WorkflowDefinitionInput & { key: string };
export type State = Workflow['states'][number];
export type Transition = Workflow['transitions'][number];

export const NODE_W = 170;
export const NODE_H = 56;

/** Positions: column = shortest distance from `initial`; unreachable states go last. */
export function autoLayout(
  wf: Pick<Workflow, 'states' | 'transitions' | 'initial'>,
): Record<string, { x: number; y: number }> {
  const level = new Map<string, number>([[wf.initial, 0]]);
  const queue = [wf.initial];
  while (queue.length) {
    const s = queue.shift()!;
    for (const t of wf.transitions) {
      if (t.from.includes(s) && !level.has(t.to)) {
        level.set(t.to, level.get(s)! + 1);
        queue.push(t.to);
      }
    }
  }
  const max = Math.max(0, ...level.values());
  const columns = new Map<number, string[]>();
  for (const st of wf.states) {
    const l = level.get(st.key) ?? max + 1;
    columns.set(l, [...(columns.get(l) ?? []), st.key]);
  }
  const out: Record<string, { x: number; y: number }> = {};
  for (const [l, keys] of columns) {
    keys.forEach((k, i) => {
      out[k] = { x: l * (NODE_W + 90), y: i * (NODE_H + 60) };
    });
  }
  return out;
}

const uniqueKey = (taken: string[], base: string) => {
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}_${n}`)) n++;
  return `${base}_${n}`;
};

export function addState(wf: Workflow, key: string, label: { en: string; bn?: string }): Workflow {
  const k = uniqueKey(
    wf.states.map((s) => s.key),
    key,
  );
  return { ...wf, states: [...wf.states, { key: k, label, color: 'neutral', editable: true }] };
}

/** Removes a state and every transition into or out of it. */
export function removeState(wf: Workflow, key: string): Workflow {
  return {
    ...wf,
    states: wf.states.filter((s) => s.key !== key),
    transitions: wf.transitions
      .map((t) => ({ ...t, from: t.from.filter((f) => f !== key) }))
      .filter((t) => t.to !== key && t.from.length > 0),
  };
}

export function addTransition(
  wf: Workflow,
  from: string,
  to: string,
  label?: { en: string; bn?: string },
): Workflow {
  const key = uniqueKey(
    wf.transitions.map((t) => t.key),
    `to_${to}`,
  );
  return {
    ...wf,
    transitions: [...wf.transitions, { key, from: [from], to, label: label ?? { en: `To ${to}` } }],
  };
}

export const updateState = (wf: Workflow, key: string, fn: (s: State) => State): Workflow => ({
  ...wf,
  states: wf.states.map((s) => (s.key === key ? fn(s) : s)),
});

export const updateTransition = (
  wf: Workflow,
  key: string,
  fn: (t: Transition) => Transition,
): Workflow => ({
  ...wf,
  transitions: wf.transitions.map((t) => (t.key === key ? fn(t) : t)),
});

export interface SimStep {
  name: Transition['label'];
  applies: boolean;
  rule: 'any' | 'all';
  approvers: string[];
}

export interface SimResult {
  transition: Transition;
  allowed: boolean;
  permission: string;
  steps: SimStep[];
}

/** What a record in `state` with `values` could do (conditions with the runtime evaluator). */
export function simulate(
  wf: Workflow,
  state: string,
  values: Record<string, unknown>,
): SimResult[] {
  const data = { ...values, today: '2026-12-05' };
  const ok = (expr: unknown) => {
    if (expr === undefined) return true;
    try {
      return evaluateCondition(expr, data);
    } catch {
      return false;
    }
  };
  return wf.transitions
    .filter((t) => t.from.includes(state))
    .map((t) => ({
      transition: t,
      allowed: ok(t.condition),
      permission: `wf.${wf.key}.${t.key}`,
      steps: (t.approval?.steps ?? []).map((s) => ({
        name: s.name,
        applies: ok(s.condition),
        rule: s.rule,
        approvers: s.approvers.map((a) => `${a.type}: ${String(a.value)}`),
      })),
    }));
}
