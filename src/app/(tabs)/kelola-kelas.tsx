import { AssistantRoute, ClassListScreen } from '../../features/practicum';

export default function ManageClassesTab() {
  return <AssistantRoute access="aslab"><ClassListScreen embeddedInTab /></AssistantRoute>;
}
