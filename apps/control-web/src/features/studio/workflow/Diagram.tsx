'use client';
// State diagram of a workflow (wireframe studio-workflow-designer.md §2, P3-10) on React Flow:
// states as nodes (auto layout, draggable for readability), transitions as labelled edges.
// Clicking selects; dragging from one state's handle to another creates a transition. The
// keyboard / screen-reader way to edit is the table view next to it.
import '@xyflow/react/dist/style.css';

import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Background,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  useNodesState,
} from '@xyflow/react';
import { useEffect, useMemo } from 'react';

import { autoLayout, NODE_H, NODE_W, type Workflow } from './model';

type StateNode = Node<
  { label: string; initial: boolean; final: boolean; selected: boolean; tags: string },
  'state'
>;

function StateBox({ data }: NodeProps<StateNode>) {
  return (
    <div
      className={`flex flex-col justify-center rounded-md border bg-background px-3 text-sm shadow-sm ${data.selected ? 'border-ring ring-2 ring-ring/40' : ''}`}
      style={{ width: NODE_W, height: NODE_H }}
    >
      <Handle type="target" position={Position.Left} />
      <span className="truncate font-medium">{data.label}</span>
      {data.tags ? (
        <span className="truncate text-xs text-muted-foreground">{data.tags}</span>
      ) : null}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { state: StateBox };

export default function Diagram({
  wf,
  selected,
  onSelect,
  onConnect,
  editable,
}: {
  wf: Workflow;
  selected: { kind: 'state' | 'transition'; key: string } | null;
  onSelect: (s: { kind: 'state' | 'transition'; key: string }) => void;
  onConnect: (from: string, to: string) => void;
  editable: boolean;
}) {
  const { t, locale } = useI18n();
  const layout = useMemo(() => autoLayout(wf), [wf]);
  const build = (): StateNode[] =>
    wf.states.map((s) => ({
      id: s.key,
      type: 'state',
      position: layout[s.key] ?? { x: 0, y: 0 },
      data: {
        label: resolveText(s.label, locale),
        initial: s.key === wf.initial,
        final: s.final === true,
        selected: selected?.kind === 'state' && selected.key === s.key,
        tags: [
          s.key === wf.initial ? t('cp.studio.wf.initial') : '',
          s.final ? t('cp.studio.wf.final') : '',
        ]
          .filter(Boolean)
          .join(' · '),
      },
      ariaLabel: resolveText(s.label, locale),
    }));
  const [nodes, setNodes, onNodesChange] = useNodesState<StateNode>(build());
  // Keep dragged positions; refresh labels/flags and new states when the definition changes.
  useEffect(() => {
    setNodes((prev) => {
      const pos = new Map(prev.map((n) => [n.id, n.position]));
      return build().map((n) => ({ ...n, position: pos.get(n.id) ?? n.position }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wf, selected, locale]);
  const edges: Edge[] = wf.transitions.flatMap((tr) =>
    tr.from.map((f) => ({
      id: `${tr.key}:${f}`,
      source: f,
      target: tr.to,
      label: resolveText(tr.label, locale),
      markerEnd: { type: MarkerType.ArrowClosed },
      animated: selected?.kind === 'transition' && selected.key === tr.key,
      data: { transition: tr.key },
      ariaLabel: `${resolveText(tr.label, locale)}: ${f} → ${tr.to}`,
    })),
  );
  return (
    <div className="h-[28rem] rounded-card border" data-testid="wf-diagram">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => onSelect({ kind: 'state', key: n.id })}
        onEdgeClick={(_, e) =>
          onSelect({ kind: 'transition', key: String(e.data?.['transition']) })
        }
        onConnect={(c) => editable && c.source && c.target && onConnect(c.source, c.target)}
        nodesConnectable={editable}
        fitView
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
