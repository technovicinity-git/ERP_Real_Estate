import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { pick } from '../stories/copy.js';
import { KanbanBoard } from './KanbanBoard.js';

const meta = { title: 'Composites/KanbanBoard', component: KanbanBoard } satisfies Meta<
  typeof KanbanBoard
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    lanes: ['New', 'Contacted', 'Site visit', 'Won'],
    moveTo: (n: string) => `Move ${n} to`,
    empty: 'Nothing here',
    count: (n: number) => `${n}`,
  },
  bn: {
    lanes: ['নতুন', 'যোগাযোগ হয়েছে', 'সাইট ভিজিট', 'সফল'],
    moveTo: (n: string) => `${n}-কে সরান`,
    empty: 'এখানে কিছু নেই',
    count: (n: number) => `${n}`,
  },
};

function Board({ lang }: { lang: typeof copy.en }) {
  const lanes = ['new', 'contacted', 'site_visit_scheduled', 'won'].map((value, i) => ({
    value,
    label: lang.lanes[i]!,
    color: value === 'won' ? 'success' : 'info',
  }));
  const [cards, setCards] = useState([
    { id: '1', lane: 'new', name: 'Rahim Uddin', title: 'Rahim Uddin', meta: '01811-222333' },
    { id: '2', lane: 'new', name: 'Nasima Akter', title: 'Nasima Akter', meta: '01722-111222' },
    { id: '3', lane: 'contacted', name: 'Karim Ahmed', title: 'Karim Ahmed', meta: '01711-000001' },
  ]);
  return (
    <KanbanBoard
      lanes={lanes}
      cards={cards}
      onMove={(id, lane) => setCards((cs) => cs.map((c) => (c.id === id ? { ...c, lane } : c)))}
      labels={{ moveTo: lang.moveTo, empty: lang.empty, count: lang.count }}
    />
  );
}

export const Pipeline: Story = {
  args: { lanes: [], cards: [], onMove: () => {}, labels: copy.en },
  render: (_args, { globals }) => <Board lang={pick(globals, copy)} />,
};
