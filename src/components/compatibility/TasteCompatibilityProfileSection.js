import { useCallback } from 'react';
import { router } from 'expo-router';

import { useTasteCompatibility } from '../../hooks/useTasteCompatibility';
import TasteCompatibilityCard from './TasteCompatibilityCard';

/**
 * Other-user profile mount for Taste Compatibility.
 * Hidden for self / limited / missing peer id.
 */
export default function TasteCompatibilityProfileSection({
  peerUserId,
  peerUsername,
  isSelf = false,
  limited = false,
  enabled = true,
}) {
  const {
    result,
    uiState,
    errorCode,
    loading,
    compare,
  } = useTasteCompatibility(peerUserId);

  const openDetail = useCallback(() => {
    if (!peerUsername) return;
    router.push({
      pathname: '/compatibility/[username]',
      params: {
        username: peerUsername,
        peerUserId: peerUserId || undefined,
      },
    });
  }, [peerUsername, peerUserId]);

  if (!enabled || isSelf || limited || !peerUserId || !peerUsername) {
    return null;
  }

  return (
    <TasteCompatibilityCard
      result={result}
      uiState={uiState}
      errorCode={errorCode}
      loading={loading}
      onCompare={compare}
      onOpenDetail={openDetail}
    />
  );
}
