// Loading outside the app shell; inside it, (app)/loading.tsx keeps the shell on screen.
import { LoadingContent } from '../features/states/LoadingContent';

export default function Loading() {
  return (
    <div className="p-4 sm:p-6">
      <LoadingContent />
    </div>
  );
}
