import { ActivityIndicator, View } from 'react-native';

import { useAuth } from '../auth/AuthContext';
import { resolveSessionDestination } from '../auth/sessionRouting';
import AuthGateway from '../components/auth/AuthGateway';
import { startupLog } from '../diagnostics/startup';
import { colors } from '../theme';
import { useTracking } from '../tracking/TrackingContext';

/**
 * Entry route. AuthGateway for signed-out users.
 * Tabs/onboarding navigation is owned by RootStack (resolveRootRedirect).
 * Returning null (not an opaque View) avoids an Android Fabric leftover host
 * covering (tabs) in black while replace settles.
 */
export default function Index() {
  const { ready: authReady, session } = useAuth();
  const { ready, onboardingComplete, demoMode } = useTracking();
  const signedIn = Boolean(session?.user?.id);
  const destination = resolveSessionDestination({
    signedIn,
    onboardingComplete,
    demoMode,
  });

  if (!authReady || !ready) {
    return (
      <View
        style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}
        onLayout={() => startupLog('index_layout', { branch: 'boot' })}
      >
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (destination !== 'gateway') {
    startupLog('index_render', { branch: destination, paint: 'null' });
    return null;
  }
  startupLog('index_render', { branch: 'gateway' });
  return <AuthGateway />;
}
