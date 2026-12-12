import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import TasteCompatibilityDetailView from '../../components/compatibility/TasteCompatibilityDetailView';
import { useAuth } from '../../auth/AuthContext';
import { useProfile } from '../../profile/ProfileContext';
import { useTasteCompatibility } from '../../hooks/useTasteCompatibility';
import { fetchPublicProfileByUsername } from '../../services/supabase/social';
import { colors } from '../../theme';

export default function TasteCompatibilityScreen() {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { profile: ownProfile } = useProfile();
  const params = useLocalSearchParams();
  const username = String(params.username || '');
  const peerUserIdParam = params.peerUserId ? String(params.peerUserId) : null;

  const [peerPayload, setPeerPayload] = useState(null);
  const [peerLoading, setPeerLoading] = useState(true);
  const [loadedUsername, setLoadedUsername] = useState(username);

  // Reset peer state when the route username changes (React “adjust state during render”).
  if (username !== loadedUsername) {
    setLoadedUsername(username);
    setPeerPayload(null);
    setPeerLoading(true);
  }

  useEffect(() => {
    if (!session?.user?.id) {
      router.replace('/sign-in');
    }
  }, [session?.user?.id]);

  useEffect(() => {
    let active = true;
    fetchPublicProfileByUsername(username)
      .then((payload) => {
        if (!active) return;
        setPeerPayload(payload);
        setPeerLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setPeerPayload(null);
        setPeerLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username]);

  const peerUserId = peerUserIdParam || peerPayload?.profile?.userId || null;
  const {
    result,
    uiState,
    errorCode,
    loading,
    refreshing,
    compare,
    refresh,
  } = useTasteCompatibility(peerUserId);

  const actorProfile = useMemo(() => ({
    username: ownProfile?.username || null,
    avatarUrl: ownProfile?.avatarUrl || null,
    displayName: ownProfile?.displayName || null,
  }), [ownProfile]);

  // Own profile / self — leave
  useEffect(() => {
    if (peerPayload?.isSelf) {
      router.back();
    }
  }, [peerPayload?.isSelf]);

  if (peerLoading || !session?.user?.id) {
    return (
      <View style={[styles.centered, { paddingTop: insets.top }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <TasteCompatibilityDetailView
        actorProfile={actorProfile}
        peerProfile={peerPayload?.profile || { username }}
        result={result}
        uiState={uiState}
        errorCode={errorCode}
        loading={loading}
        refreshing={refreshing}
        onCompare={compare}
        onRefresh={refresh}
        onBack={() => router.back()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
});
