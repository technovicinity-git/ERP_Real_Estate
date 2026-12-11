import { ConsoleShell } from '../features/shell/ConsoleShell';
import { NotFoundContent } from '../features/states/NotFoundContent';

export default function NotFound() {
  return (
    <ConsoleShell>
      <NotFoundContent />
    </ConsoleShell>
  );
}
