import JoinedRemoteSyncWorkspace from '@/core/components/remote-sync/JoinedRemoteSyncWorkspace';
import RemoteSyncOnboarding from '@/core/components/remote-sync/RemoteSyncOnboarding';
import { useRemoteSyncConnection } from '@/core/hooks/useRemoteSyncConnection';

export default function RemoteSyncPage() {
  const { connection } = useRemoteSyncConnection();

  return connection ? <JoinedRemoteSyncWorkspace /> : <RemoteSyncOnboarding />;
}
