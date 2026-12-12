import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useSystemBottomPadding } from '../layout/systemInsets';

import ProfileHeader from '../components/profile/ProfileHeader';
import PrimaryButton from '../components/ui/PrimaryButton';
import { useAuth } from '../auth/AuthContext';
import { useProfile } from '../profile/ProfileContext';
import {
  PROFILE_BIO_MAX,
  isValidBio,
  isValidDisplayName,
  isValidUsername,
  normalizeBio,
  normalizeDisplayName,
  normalizeUsername,
} from '../services/supabase/profileRules';
import { canEnableDiscovery, canPublishProfile } from '../services/supabase/socialRules';
import { pickProfileImage } from '../services/supabase/profileMedia';
import {
  fetchOwnTasteCompatibilityVisibility,
  normalizeTasteCompatibilityVisibility,
  TASTE_COMPATIBILITY_VISIBILITY,
  updateOwnTasteCompatibilityVisibility,
} from '../services/supabase/tasteCompatibilitySettings';
import { invalidateTasteCompatibilityForActor } from '../tracking/compatibility/tasteCompatibilitySession';
import { colors, radii, spacing, typography } from '../theme';

export default function EditProfileScreen() {
  const { userId } = useProfile();

  useEffect(() => {
    if (!userId) {
      router.replace('/(tabs)/profile');
    }
  }, [userId]);

  if (!userId) {
    return null;
  }

  return <EditProfileForm key={userId} />;
}

function EditProfileForm() {
  const { t } = useTranslation();
  const { email } = useAuth();
  const bottomPad = useSystemBottomPadding(spacing.xl);
  const {
    userId,
    profile,
    loading,
    saving,
    uploadProgress,
    saveProfile,
    uploadAndSaveImage,
    removeImage,
  } = useProfile();
  const [displayName, setDisplayName] = useState(profile.displayName || '');
  const [username, setUsername] = useState(profile.username || '');
  const [bio, setBio] = useState(profile.bio || '');
  const [isPublic, setIsPublic] = useState(Boolean(profile.isPublic));
  const [allowProfileDiscovery, setAllowProfileDiscovery] = useState(
    Boolean(profile.allowProfileDiscovery)
  );
  const [shareActivityWithFollowers, setShareActivityWithFollowers] = useState(
    Boolean(profile.shareActivityWithFollowers)
  );
  const [tasteVisibility, setTasteVisibility] = useState(
    TASTE_COMPATIBILITY_VISIBILITY.NOBODY
  );
  const [tasteVisibilityLoaded, setTasteVisibilityLoaded] = useState(false);
  const [tasteVisibilitySaving, setTasteVisibilitySaving] = useState(false);
  const [tasteVisibilityError, setTasteVisibilityError] = useState(null);
  const [tasteVisibilitySaved, setTasteVisibilitySaved] = useState(false);
  const [tasteVisibilityUserId, setTasteVisibilityUserId] = useState(userId);
  const [dirty, setDirty] = useState(false);
  const [localError, setLocalError] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);
  const [preview, setPreview] = useState({ avatarUrl: null, bannerUrl: null });
  const [pendingKind, setPendingKind] = useState(null);
  const [seedKey, setSeedKey] = useState(profile.updatedAt || 'empty');
  const tasteRequestSeq = useRef(0);

  // Seed fields once profile finishes loading, without clobbering in-progress edits.
  if (!loading && !dirty && !saving && (profile.updatedAt || 'empty') !== seedKey) {
    setSeedKey(profile.updatedAt || 'empty');
    setDisplayName(profile.displayName || '');
    setUsername(profile.username || '');
    setBio(profile.bio || '');
    setIsPublic(Boolean(profile.isPublic));
    setAllowProfileDiscovery(Boolean(profile.allowProfileDiscovery));
    setShareActivityWithFollowers(Boolean(profile.shareActivityWithFollowers));
    setLocalError(null);
    setStatusMessage(null);
  }

  // Reset taste-visibility load flags when the signed-in user changes.
  if (userId !== tasteVisibilityUserId) {
    setTasteVisibilityUserId(userId);
    setTasteVisibilityLoaded(false);
    setTasteVisibilityError(null);
    setTasteVisibilitySaved(false);
  }

  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    const seq = tasteRequestSeq.current + 1;
    tasteRequestSeq.current = seq;
    fetchOwnTasteCompatibilityVisibility(userId)
      .then((row) => {
        if (!active || tasteRequestSeq.current !== seq) return;
        setTasteVisibility(normalizeTasteCompatibilityVisibility(row.visibility));
        setTasteVisibilityLoaded(true);
      })
      .catch(() => {
        if (!active || tasteRequestSeq.current !== seq) return;
        setTasteVisibility(TASTE_COMPATIBILITY_VISIBILITY.NOBODY);
        setTasteVisibilityLoaded(true);
        setTasteVisibilityError('load_failed');
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const onSelectTasteVisibility = async (nextRaw) => {
    if (!userId || tasteVisibilitySaving) return;
    const next = normalizeTasteCompatibilityVisibility(nextRaw);
    if (next === tasteVisibility && tasteVisibilityLoaded) return;
    const previous = tasteVisibility;
    const seq = tasteRequestSeq.current + 1;
    tasteRequestSeq.current = seq;
    setTasteVisibility(next);
    setTasteVisibilitySaving(true);
    setTasteVisibilityError(null);
    setTasteVisibilitySaved(false);
    try {
      const saved = await updateOwnTasteCompatibilityVisibility(userId, next);
      if (tasteRequestSeq.current !== seq) return;
      setTasteVisibility(normalizeTasteCompatibilityVisibility(saved.visibility));
      setTasteVisibilitySaved(true);
      invalidateTasteCompatibilityForActor(userId);
    } catch {
      if (tasteRequestSeq.current !== seq) return;
      setTasteVisibility(previous);
      setTasteVisibilityError('save_failed');
    } finally {
      if (tasteRequestSeq.current === seq) {
        setTasteVisibilitySaving(false);
      }
    }
  };

  const draftFields = useMemo(() => ({
    displayName: normalizeDisplayName(displayName),
    username: normalizeUsername(username),
    bio: normalizeBio(bio),
    isPublic: Boolean(isPublic),
    allowProfileDiscovery: Boolean(!isPublic && allowProfileDiscovery),
    shareActivityWithFollowers: Boolean(shareActivityWithFollowers),
  }), [allowProfileDiscovery, bio, displayName, isPublic, shareActivityWithFollowers, username]);

  const headerProfile = useMemo(() => ({
    ...profile,
    displayName: draftFields.displayName || profile.displayName,
    username: draftFields.username || profile.username,
    bio: draftFields.bio,
    avatarUrl: preview.avatarUrl || profile.avatarUrl,
    bannerUrl: preview.bannerUrl || profile.bannerUrl,
  }), [draftFields, preview.avatarUrl, preview.bannerUrl, profile]);

  const markDirty = (setter) => (value) => {
    setDirty(true);
    setLocalError(null);
    setStatusMessage(null);
    setter(value);
  };

  const confirmDiscard = (onDiscard) => {
    if (!dirty && !saving && !preview.avatarUrl && !preview.bannerUrl) {
      onDiscard();
      return;
    }
    Alert.alert(t('profile.discardTitle'), t('profile.discardMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('profile.discard'), style: 'destructive', onPress: onDiscard },
    ]);
  };

  const onSave = async () => {
    if (saving) {
      return;
    }
    if (!isValidDisplayName(draftFields.displayName)) {
      setLocalError('invalid_display_name');
      return;
    }
    if (!isValidUsername(draftFields.username)) {
      setLocalError('invalid_username');
      return;
    }
    if (!isValidBio(draftFields.bio)) {
      setLocalError('invalid_bio');
      return;
    }
    if (!canPublishProfile({ username: draftFields.username, isPublic: draftFields.isPublic })) {
      setLocalError('public_requires_username');
      return;
    }
    if (!canEnableDiscovery({
      username: draftFields.username,
      allowProfileDiscovery: draftFields.allowProfileDiscovery,
    })) {
      setLocalError('discovery_requires_username');
      return;
    }
    setLocalError(null);
    setStatusMessage(null);
    try {
      await saveProfile(draftFields);
      setDirty(false);
      Alert.alert(t('profile.saveSuccessTitle'), t('profile.saveSuccessBody'));
      router.back();
    } catch (error) {
      setLocalError(error.code || 'profile_save_failed');
    }
  };

  const pickAndUpload = async (kind) => {
    if (saving) {
      return;
    }
    setLocalError(null);
    setStatusMessage(null);
    try {
      const asset = await pickProfileImage(kind);
      if (!asset) {
        return;
      }
      setPreview((current) => ({
        ...current,
        [kind === 'avatar' ? 'avatarUrl' : 'bannerUrl']: asset.uri,
      }));
      setPendingKind(kind);
      setStatusMessage('uploadingPhoto');
      await uploadAndSaveImage(kind, asset);
      setPreview((current) => ({
        ...current,
        [kind === 'avatar' ? 'avatarUrl' : 'bannerUrl']: null,
      }));
      setPendingKind(null);
      setStatusMessage(null);
      Alert.alert(
        t('profile.photoSaveSuccessTitle'),
        t(kind === 'avatar' ? 'profile.avatarSaveSuccessBody' : 'profile.bannerSaveSuccessBody')
      );
    } catch (error) {
      setPendingKind(null);
      setStatusMessage(null);
      setLocalError(error.code || 'upload_failed');
    }
  };

  const onRemoveImage = async (kind) => {
    if (saving) {
      return;
    }
    const previewKey = kind === 'avatar' ? 'avatarUrl' : 'bannerUrl';
    const savedPath = kind === 'avatar' ? profile.avatarPath : profile.bannerPath;
    setLocalError(null);
    setStatusMessage(null);
    if (!savedPath && preview[previewKey]) {
      setPreview((current) => ({ ...current, [previewKey]: null }));
      return;
    }
    try {
      setPendingKind(kind);
      await removeImage(kind);
      setPreview((current) => ({ ...current, [previewKey]: null }));
      setPendingKind(null);
      setStatusMessage(null);
      Alert.alert(
        t('profile.photoRemovedTitle'),
        t(kind === 'avatar' ? 'profile.avatarRemovedBody' : 'profile.bannerRemovedBody')
      );
    } catch (error) {
      setPendingKind(null);
      setLocalError(error.code || 'profile_save_failed');
    }
  };

  const hasPreview = Boolean(preview.avatarUrl || preview.bannerUrl);

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottomPad }]}
        keyboardShouldPersistTaps="handled"
      >
        <ProfileHeader
          profile={headerProfile}
          onPressAvatar={() => {
            Alert.alert(t('profile.avatarActions'), undefined, [
              { text: t('profile.choosePhoto'), onPress: () => pickAndUpload('avatar') },
              profile.avatarPath || preview.avatarUrl
                ? { text: t('profile.removePhoto'), style: 'destructive', onPress: () => onRemoveImage('avatar') }
                : null,
              { text: t('common.cancel'), style: 'cancel' },
            ].filter(Boolean));
          }}
          onPressBanner={() => {
            Alert.alert(t('profile.bannerActions'), undefined, [
              { text: t('profile.choosePhoto'), onPress: () => pickAndUpload('banner') },
              profile.bannerPath || preview.bannerUrl
                ? { text: t('profile.removePhoto'), style: 'destructive', onPress: () => onRemoveImage('banner') }
                : null,
              { text: t('common.cancel'), style: 'cancel' },
            ].filter(Boolean));
          }}
          onImageError={(kind) => {
            setLocalError(kind === 'banner' ? 'banner_load_failed' : 'avatar_load_failed');
          }}
        />

        <View style={styles.form}>
          {(dirty || hasPreview) && !saving ? (
            <Text style={styles.notice}>{t('profile.unsavedChanges')}</Text>
          ) : null}
          <Text style={styles.meta}>{t('profile.photoUploadsOnSelect')}</Text>
          <Field
            label={t('profile.displayName')}
            value={displayName}
            onChangeText={markDirty(setDisplayName)}
            maxLength={80}
            autoCapitalize="words"
          />
          <Field
            label={t('profile.username')}
            value={username}
            onChangeText={markDirty(setUsername)}
            maxLength={24}
            autoCapitalize="none"
            autoCorrect={false}
            prefix="@"
          />
          <Field
            label={t('profile.bio')}
            value={bio}
            onChangeText={markDirty(setBio)}
            maxLength={PROFILE_BIO_MAX}
            multiline
            helper={t('profile.bioCount', { count: normalizeBio(bio).length, max: PROFILE_BIO_MAX })}
          />
          <View style={styles.field}>
            <Text style={styles.label}>{t('profile.visibility')}</Text>
            <View style={styles.visibilityRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: !isPublic }}
                onPress={() => markDirty(setIsPublic)(false)}
                style={[styles.visibilityChip, !isPublic && styles.visibilityChipActive]}
              >
                <Text style={[styles.visibilityText, !isPublic && styles.visibilityTextActive]}>
                  {t('profile.visibilityPrivate')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: isPublic }}
                onPress={() => markDirty(setIsPublic)(true)}
                style={[styles.visibilityChip, isPublic && styles.visibilityChipActive]}
              >
                <Text style={[styles.visibilityText, isPublic && styles.visibilityTextActive]}>
                  {t('profile.visibilityPublic')}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.meta}>
              {t(isPublic ? 'profile.visibilityPublicHint' : 'profile.visibilityPrivateHint')}
            </Text>
          </View>
          {!isPublic ? (
            <View style={styles.field}>
              <Text style={styles.label}>{t('profile.discovery')}</Text>
              <View style={styles.visibilityRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: !allowProfileDiscovery }}
                  onPress={() => markDirty(setAllowProfileDiscovery)(false)}
                  style={[styles.visibilityChip, !allowProfileDiscovery && styles.visibilityChipActive]}
                >
                  <Text style={[styles.visibilityText, !allowProfileDiscovery && styles.visibilityTextActive]}>
                    {t('profile.discoveryOff')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: allowProfileDiscovery }}
                  onPress={() => markDirty(setAllowProfileDiscovery)(true)}
                  style={[styles.visibilityChip, allowProfileDiscovery && styles.visibilityChipActive]}
                >
                  <Text style={[styles.visibilityText, allowProfileDiscovery && styles.visibilityTextActive]}>
                    {t('profile.discoveryOn')}
                  </Text>
                </Pressable>
              </View>
              <Text style={styles.meta}>{t('profile.discoveryHint')}</Text>
            </View>
          ) : null}
          <View style={styles.field}>
            <Text style={styles.label}>{t('profile.shareActivity')}</Text>
            <View style={styles.visibilityRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: !shareActivityWithFollowers }}
                onPress={() => markDirty(setShareActivityWithFollowers)(false)}
                style={[styles.visibilityChip, !shareActivityWithFollowers && styles.visibilityChipActive]}
              >
                <Text style={[styles.visibilityText, !shareActivityWithFollowers && styles.visibilityTextActive]}>
                  {t('profile.shareActivityOff')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: shareActivityWithFollowers }}
                onPress={() => markDirty(setShareActivityWithFollowers)(true)}
                style={[styles.visibilityChip, shareActivityWithFollowers && styles.visibilityChipActive]}
              >
                <Text style={[styles.visibilityText, shareActivityWithFollowers && styles.visibilityTextActive]}>
                  {t('profile.shareActivityOn')}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.meta}>{t('profile.shareActivityHint')}</Text>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>{t('compatibility.settings.title')}</Text>
            <Text style={styles.meta}>{t('compatibility.settings.intro')}</Text>
            <View style={styles.visibilityRow}>
              {[
                TASTE_COMPATIBILITY_VISIBILITY.EVERYONE,
                TASTE_COMPATIBILITY_VISIBILITY.FOLLOWERS,
                TASTE_COMPATIBILITY_VISIBILITY.NOBODY,
              ].map((option) => {
                const selected = tasteVisibility === option;
                return (
                  <Pressable
                    key={option}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: !tasteVisibilityLoaded || tasteVisibilitySaving }}
                    disabled={!tasteVisibilityLoaded || tasteVisibilitySaving}
                    onPress={() => onSelectTasteVisibility(option)}
                    style={[styles.visibilityChip, selected && styles.visibilityChipActive]}
                  >
                    <Text style={[styles.visibilityText, selected && styles.visibilityTextActive]}>
                      {t(`compatibility.settings.options.${option}`)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.meta}>
              {t(`compatibility.settings.hints.${tasteVisibility}`)}
            </Text>
            <Text style={styles.meta}>{t('compatibility.settings.bilateral')}</Text>
            <Text style={styles.meta}>{t('compatibility.settings.noHistory')}</Text>
            {!tasteVisibilityLoaded || tasteVisibilitySaving ? (
              <Text style={styles.meta}>
                {tasteVisibilitySaving
                  ? t('compatibility.settings.saving')
                  : t('common.loading')}
              </Text>
            ) : null}
            {tasteVisibilitySaved ? (
              <Text style={styles.meta}>{t('compatibility.settings.saved')}</Text>
            ) : null}
            {tasteVisibilityError ? (
              <Text style={styles.error}>
                {t(`compatibility.settings.errors.${tasteVisibilityError}`, {
                  defaultValue: t('compatibility.settings.errors.generic'),
                })}
              </Text>
            ) : null}
          </View>
          <Text style={styles.meta}>{t('profile.emailReadOnly', { email })}</Text>
          {uploadProgress != null || pendingKind ? (
            <Text style={styles.meta}>
              {t('profile.uploadProgress', {
                percent: Math.round((uploadProgress == null ? 0.1 : uploadProgress) * 100),
              })}
            </Text>
          ) : null}
          {statusMessage ? <Text style={styles.meta}>{t(`profile.${statusMessage}`)}</Text> : null}
          {localError ? (
            <Text style={styles.error}>
              {t(`profile.errors.${localError}`, { defaultValue: t('profile.errors.generic') })}
            </Text>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('social.block.listTitle')}
          onPress={() => router.push('/users/blocked')}
          style={({ pressed }) => [styles.blockedLink, pressed && styles.blockedLinkPressed]}
        >
          <Text style={styles.blockedLinkText}>{t('social.block.listTitle')}</Text>
          <Text style={styles.meta}>{t('social.block.listHint')}</Text>
        </Pressable>

        <View style={styles.actions}>
          <PrimaryButton
            label={saving ? t('profile.saving') : t('profile.save')}
            onPress={onSave}
            disabled={saving}
          />
          <PrimaryButton
            label={t('common.cancel')}
            variant="secondary"
            disabled={saving}
            onPress={() => confirmDiscard(() => router.back())}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  value,
  onChangeText,
  helper,
  prefix,
  multiline = false,
  ...rest
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputWrap, multiline && styles.inputMultiline]}>
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholderTextColor={colors.textMuted}
          style={[styles.input, multiline && styles.inputArea]}
          multiline={multiline}
          {...rest}
        />
      </View>
      {helper ? <Text style={styles.meta}>{helper}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    gap: spacing.md,
  },
  form: {
    paddingHorizontal: spacing.md,
    gap: spacing.md,
  },
  actions: {
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  blockedLink: {
    marginHorizontal: spacing.md,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: spacing.xs,
  },
  blockedLinkPressed: {
    opacity: 0.85,
  },
  blockedLinkText: {
    ...typography.body,
    color: colors.primary,
    fontWeight: '600',
  },
  field: {
    gap: spacing.xs,
  },
  visibilityRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  visibilityChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  visibilityChipActive: {
    borderColor: colors.primary,
    backgroundColor: colors.surfaceElevated,
  },
  visibilityText: {
    ...typography.label,
    color: colors.textSecondary,
  },
  visibilityTextActive: {
    color: colors.primary,
  },
  label: {
    ...typography.label,
    color: colors.textSecondary,
  },
  inputWrap: {
    minHeight: 44,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
  },
  inputMultiline: {
    alignItems: 'flex-start',
    paddingVertical: spacing.sm,
  },
  prefix: {
    ...typography.body,
    color: colors.textMuted,
    marginRight: 2,
  },
  input: {
    flex: 1,
    color: colors.text,
    ...typography.body,
    paddingVertical: Platform.OS === 'ios' ? 10 : 8,
  },
  inputArea: {
    minHeight: 88,
    textAlignVertical: 'top',
  },
  meta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  notice: {
    ...typography.caption,
    color: colors.primary,
  },
  error: {
    ...typography.caption,
    color: colors.status.dropped,
  },
});
