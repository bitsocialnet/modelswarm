import '../../lib/bug-report-log';
import { isSharedGatewayPath } from '../../lib/discussion-origin';
export const bugReportingEnabled = import.meta.env.VITE_DISCUSSION_OFFLINE !== '1' && !isSharedGatewayPath(window.location.pathname);
let loading = false;
export async function openBugReport() {
  if (!bugReportingEnabled) return;
  if (loading) return;
  loading = true;
  try {
    const { openDialog } = await import('./bug-report-modal');
    openDialog();
  } catch {
    window.alert('The bug report form could not load. Please try again.');
  } finally {
    loading = false;
  }
}
