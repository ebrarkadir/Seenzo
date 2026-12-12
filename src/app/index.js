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
 *
 * After redirect away from the gateway, keep a transparent non-interactive host.
 * Returning null can leave an Android Fabric surface painted pure black that
 * also intercepts touches while (tabs) remains mounted underneath.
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
    startupLog('index_render', { branch: destination, paint: 'passthrough' });
    return (
      <View
        pointerEvents="none"
        collapsable={false}
        style={{ flex: 1, backgroundColor: 'transparent' }}
      />
    );
  }
  startupLog('index_render', { branch: 'gateway' });
  return <AuthGateway />;
}
