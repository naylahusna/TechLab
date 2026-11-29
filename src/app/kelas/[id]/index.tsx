import { Redirect, useLocalSearchParams } from 'expo-router';

import { AssistantRoute, ClassDetailScreen } from '../../../features/practicum';

export default function ClassDetailRoute() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  if (typeof id !== 'string' || !id) return <Redirect href="/kelas" />;
  return (
    <AssistantRoute access="aslab">
      <ClassDetailScreen classId={id} />
    </AssistantRoute>
  );
}
