import { Component } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors, spacing, typography } from '../../theme';
import { startupLog } from '../../diagnostics/startup';

/**
 * Last-resort UI for render crashes. Prevents a silent black screen when a
 * child throws during concurrent or sync rendering.
 */
export default class RootErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    startupLog('error_boundary', {
      message: String(error?.message || error || 'unknown').slice(0, 120),
      componentStack: String(info?.componentStack || '').slice(0, 160),
    });
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }
    const message = String(this.state.error?.message || this.state.error || 'Unknown render error');
    return (
      <View style={styles.wrap} onLayout={() => startupLog('error_boundary_layout')}>
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.body}>{message}</Text>
        <Text style={styles.hint}>Reload the app from Expo Go after fixing the error.</Text>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: {
    ...typography.subtitle,
    color: colors.text,
  },
  body: {
    ...typography.body,
    color: colors.status.dropped,
  },
  hint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
