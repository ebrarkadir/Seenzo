import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '../auth/AuthContext';
import {
  fetchTasteCompatibility,
} from '../services/supabase/tasteCompatibility';
import {
  clearTasteCompatibilitySession,
  getTasteCompatibilityCached,
  getTasteCompatibilityRevision,
  invalidateTasteCompatibilityPeer,
  setTasteCompatibilityActor,
  setTasteCompatibilityCached,
  subscribeTasteCompatibilityCache,
} from '../tracking/compatibility/tasteCompatibilitySession';

/**
 * Session-scoped Taste Compatibility fetch with dedupe and stale-response guards.
 * Does not auto-fetch — call compare() / refresh() explicitly (protects request budgets).
 */
export function useTasteCompatibility(peerUserId) {
  const { session } = useAuth();
  const actorId = session?.user?.id || null;
  const [result, setResult] = useState(null);
  const [uiState, setUiState] = useState('idle'); // idle | loading | ready | error
  const [errorCode, setErrorCode] = useState(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestSeq = useRef(0);
  const inFlightPeer = useRef(null);
  const peerRef = useRef(peerUserId);
  const resultRef = useRef(null);
  const uiStateRef = useRef('idle');
  const sessionUserIdRef = useRef(session?.user?.id || null);

  useEffect(() => {
    peerRef.current = peerUserId;
  }, [peerUserId]);

  useEffect(() => {
    resultRef.current = result;
  }, [result]);

  useEffect(() => {
    uiStateRef.current = uiState;
  }, [uiState]);

  useEffect(() => {
    sessionUserIdRef.current = session?.user?.id || null;
  }, [session?.user?.id]);

  const resetLocalState = useCallback(() => {
    setResult(null);
    setUiState('idle');
    setErrorCode(null);
    setRetryAfterSeconds(null);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    setTasteCompatibilityActor(actorId);
    if (!actorId) {
      clearTasteCompatibilitySession();
      // External auth signal — clear mounted Compatibility state for this actor.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sync module session + UI on logout
      resetLocalState();
    }
  }, [actorId, resetLocalState]);

  // Restore cache when peer/actor changes; drop stale UI for a different peer.
  // Subscribe so title-rating invalidation clears mounted cards/detail.
  useEffect(() => {
    requestSeq.current += 1;
    inFlightPeer.current = null;

    const applyCachedOrIdle = () => {
      if (!actorId || !peerUserId) {
        setResult((prev) => (prev == null ? prev : null));
        setUiState((prev) => (prev === 'idle' ? prev : 'idle'));
        setErrorCode((prev) => (prev == null ? prev : null));
        setRetryAfterSeconds((prev) => (prev == null ? prev : null));
        setRefreshing((prev) => (prev ? false : prev));
        return;
      }
      const cached = getTasteCompatibilityCached(actorId, peerUserId);
      if (cached && cached.peerUserId === peerUserId) {
        setResult(cached);
        setUiState('ready');
        setErrorCode(null);
        setRetryAfterSeconds(null);
        setRefreshing(false);
        return;
      }
      setResult((prev) => (prev == null ? prev : null));
      setUiState((prev) => (prev === 'idle' ? prev : 'idle'));
      setErrorCode((prev) => (prev == null ? prev : null));
      setRetryAfterSeconds((prev) => (prev == null ? prev : null));
      setRefreshing((prev) => (prev ? false : prev));
    };

    applyCachedOrIdle();

    const unsubscribe = subscribeTasteCompatibilityCache((_revision, reason) => {
      if (reason === 'invalidate_actor' || reason === 'clear') {
        requestSeq.current += 1;
        inFlightPeer.current = null;
        applyCachedOrIdle();
      }
    });

    return unsubscribe;
  }, [actorId, peerUserId]);

  const compare = useCallback(async (options = {}) => {
    const force = Boolean(options.force);
    if (!actorId || !peerUserId) {
      setErrorCode('auth');
      setUiState('error');
      return null;
    }
    if (inFlightPeer.current === peerUserId) {
      return null;
    }

    const softRefresh = force
      && uiStateRef.current === 'ready'
      && resultRef.current != null;

    if (force) {
      // Silent peer delete — bypass cache without clearing mounted UI mid-refresh.
      invalidateTasteCompatibilityPeer(actorId, peerUserId);
    }

    const writeRevision = getTasteCompatibilityRevision();
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    inFlightPeer.current = peerUserId;

    if (softRefresh) {
      setRefreshing(true);
      setErrorCode(null);
      setRetryAfterSeconds(null);
    } else {
      setUiState('loading');
      setErrorCode(null);
      setRetryAfterSeconds(null);
      setRefreshing(false);
    }

    const requestId = `${seq}-${peerUserId.slice(0, 8)}`;
    try {
      const next = await fetchTasteCompatibility(peerUserId, { requestId });
      if (requestSeq.current !== seq || peerRef.current !== peerUserId) {
        return null;
      }
      if (actorId !== sessionUserIdRef.current) {
        return null;
      }
      if (getTasteCompatibilityRevision() !== writeRevision) {
        // Title rating mutation / logout while in flight — never restore stale payload.
        resetLocalState();
        return null;
      }
      const accepted = setTasteCompatibilityCached(actorId, peerUserId, next, {
        expectedRevision: writeRevision,
      });
      if (!accepted) {
        resetLocalState();
        return null;
      }
      setResult(next);
      setUiState('ready');
      setErrorCode(null);
      setRetryAfterSeconds(null);
      setRefreshing(false);
      return next;
    } catch (error) {
      if (requestSeq.current !== seq || peerRef.current !== peerUserId) {
        return null;
      }
      const code = error?.code || 'temporary_failure';
      setErrorCode(code);
      setRetryAfterSeconds(
        code === 'rate_limited' && Number.isFinite(error?.retryAfterSeconds)
          ? error.retryAfterSeconds
          : null,
      );
      setUiState('error');
      setRefreshing(false);
      if (!softRefresh) {
        setResult(null);
      }
      return null;
    } finally {
      if (inFlightPeer.current === peerUserId) {
        inFlightPeer.current = null;
      }
    }
  }, [actorId, peerUserId, resetLocalState]);

  const refresh = useCallback(async () => compare({ force: true }), [compare]);

  const clearLocal = useCallback(() => {
    requestSeq.current += 1;
    inFlightPeer.current = null;
    resetLocalState();
  }, [resetLocalState]);

  return {
    actorId,
    peerUserId,
    result,
    uiState,
    errorCode,
    retryAfterSeconds,
    refreshing,
    compare,
    refresh,
    clearLocal,
    hasCachedResult: Boolean(result),
    loading: uiState === 'loading',
  };
}
