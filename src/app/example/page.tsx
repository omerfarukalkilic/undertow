import { ReportView } from '@/components/report/report-view';
import { exampleReport } from '@/fixtures/example-report';

export const metadata = { title: 'Jupiter · Example investigation' };

export default function Example() {
  return <ReportView result={exampleReport} archived />;
}
