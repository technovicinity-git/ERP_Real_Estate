// Kanban board (14 §4 "Kanban", metadata views of type `kanban`): one lane per option of the
// view's select field, one card per record. Cards move by native drag and drop or — keyboard and
// touch — with the card's "Move to" select; both call `onMove`, which saves the record. Lanes are
// list regions with their count; no drag library (the select is the accessible path).
import { type DragEvent, type ReactNode, useState } from 'react';

import { cn } from '../lib/cn.js';

export interface KanbanLane {
  value: string;
  label: string;
  /** Status colour token (`success`, `warning`, …) for the lane's marker. */
  color?: string | undefined;
}

export interface KanbanCard {
  id: string;
  lane: string;
  title: ReactNode;
  /** Extra lines under the title (phone, project, follow-up date…). */
  meta?: ReactNode;
  /** Plain-text name of the card for screen readers ("Move Rahim to"). */
  name: string;
  href?: string;
}

export interface KanbanBoardProps {
  lanes: readonly KanbanLane[];
  cards: readonly KanbanCard[];
  /** Save the move; the board shows the card in its new lane once the data refreshes. */
  onMove: (cardId: string, lane: string) => void;
  /** Cards being saved (dimmed, not draggable). */
  busyIds?: ReadonlySet<string>;
  canMove?: boolean;
  labels: {
    /** "Move {name} to" (visually hidden label of the select). */
    moveTo: (name: string) => string;
    empty: string;
    /** "{count} records" for the lane heading. */
    count: (count: number) => string;
  };
  /** Renders a card link (Next Link in apps). */
  renderLink?: (href: string, children: ReactNode) => ReactNode;
  className?: string;
}

const LANE_DOT: Record<string, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-muted-foreground',
};

export function KanbanBoard({
  lanes,
  cards,
  onMove,
  busyIds,
  canMove = true,
  labels,
  renderLink,
  className,
}: KanbanBoardProps) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const drop = (e: DragEvent, lane: string) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || dragging;
    setOver(null);
    setDragging(null);
    const card = cards.find((c) => c.id === id);
    if (card && card.lane !== lane) onMove(card.id, lane);
  };

  return (
    <div data-slot="kanban" className={cn('flex snap-x gap-3 overflow-x-auto pb-2', className)}>
      {lanes.map((lane) => {
        const laneCards = cards.filter((c) => c.lane === lane.value);
        const headingId = `kanban-lane-${lane.value}`;
        return (
          <section
            key={lane.value}
            aria-labelledby={headingId}
            onDragOver={(e) => {
              if (!canMove) return;
              e.preventDefault();
              setOver(lane.value);
            }}
            onDragLeave={() => setOver((v) => (v === lane.value ? null : v))}
            onDrop={(e) => drop(e, lane.value)}
            className={cn(
              'flex w-72 shrink-0 snap-start flex-col rounded-card border bg-muted/40',
              over === lane.value && 'border-ring ring-2 ring-ring/40',
            )}
          >
            <h2
              id={headingId}
              className="flex items-center gap-2 border-b px-3 py-2 text-sm font-semibold"
            >
              <span
                aria-hidden
                className={cn(
                  'size-2 rounded-full',
                  LANE_DOT[lane.color ?? 'neutral'] ?? LANE_DOT['neutral'],
                )}
              />
              <span>{lane.label}</span>
              <span className="ms-auto text-xs font-normal text-muted-foreground">
                {labels.count(laneCards.length)}
              </span>
            </h2>
            {laneCards.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">{labels.empty}</p>
            ) : (
              <ul className="flex flex-col gap-2 p-2">
                {laneCards.map((card) => {
                  const busy = busyIds?.has(card.id) ?? false;
                  return (
                    <li
                      key={card.id}
                      draggable={canMove && !busy}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', card.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDragging(card.id);
                      }}
                      onDragEnd={() => setDragging(null)}
                      aria-busy={busy || undefined}
                      className={cn(
                        'rounded-control border bg-card p-2 text-sm shadow-xs',
                        canMove && !busy && 'cursor-grab',
                        (busy || dragging === card.id) && 'opacity-60',
                      )}
                    >
                      <div className="font-medium">
                        {card.href && renderLink ? renderLink(card.href, card.title) : card.title}
                      </div>
                      {card.meta ? (
                        <div className="mt-1 text-xs text-muted-foreground">{card.meta}</div>
                      ) : null}
                      {canMove ? (
                        <label className="mt-2 block">
                          <span className="sr-only">{labels.moveTo(card.name)}</span>
                          <select
                            value={card.lane}
                            disabled={busy}
                            onChange={(e) => onMove(card.id, e.target.value)}
                            className="h-7 w-full rounded-control border border-input bg-background px-1 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
                          >
                            {lanes.map((l) => (
                              <option key={l.value} value={l.value}>
                                {l.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
