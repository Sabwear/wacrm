'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Eye,
  EyeOff,
  Copy,
  CheckCircle2,
  XCircle,
  Loader2,
  ExternalLink,
  Zap,
  AlertTriangle,
  RotateCcw,
  Bot,
  Cloud,
  RefreshCw,
  Send,
  Trash2,
  QrCode,
  Download,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { SettingsPanelHead } from './settings-panel-head';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@/components/ui/accordion';
import type {
  WhatsAppConfig as WhatsAppConfigType,
  WhatsAppConnectionMode,
} from '@/types';

const MASKED_TOKEN = '••••••••••••••••';

type ConnectionStatus = 'connected' | 'disconnected' | 'unknown';
type ResetReason = 'token_corrupted' | 'meta_api_error' | null;

const META_ID_RE = /^\d+$/;

type MetaErrorMeta = {
  code: number | null;
  subcode: number | null;
  fbtrace_id: string | null;
  step: string;
  field?: string | null;
  message?: string | null;
};
type MetaFailure = { message: string; meta: MetaErrorMeta | null };
type WabaSubscription = {
  checked: boolean;
  subscribed: boolean | null;
  app_id_match: boolean | null;
  error?: string;
};

type BridgeQueueItem = {
  id: string;
  wa_message_id: string;
  to_target: string;
  message_type: string;
  status: 'pending' | 'claimed' | 'sent' | 'failed';
  attempts: number;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
};

type BridgeQueueState = {
  migration_required?: boolean;
  bridge_status: 'online' | 'standby' | 'offline';
  last_seen_at: string | null;
  bridge_label: string | null;
  counts: { pending: number; claimed: number; sent: number; failed: number };
  items: BridgeQueueItem[];
};

type BridgeQrState = {
  migration_required?: boolean;
  configured?: boolean;
  state: 'disconnected' | 'qr' | 'connecting' | 'open' | 'closed';
  online_status?: 'online' | 'standby' | 'offline';
  phone?: string | null;
  last_seen_at?: string | null;
  qr_updated_at?: string | null;
  qr_svg?: string | null;
  qr_data_url?: string | null;
};

export function WhatsAppConfig() {
  const t = useTranslations('Settings.whatsapp');
  const supabase = createClient();
  const {
    user,
    accountId,
    loading: authLoading,
    profileLoading,
    canEditSettings,
  } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [config, setConfig] = useState<WhatsAppConfigType | null>(null);
  const [activeMode, setActiveMode] = useState<WhatsAppConnectionMode>('meta_api');
  const [savedMode, setSavedMode] = useState<WhatsAppConnectionMode>('meta_api');
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('unknown');
  const [resetReason, setResetReason] = useState<ResetReason>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [statusMeta, setStatusMeta] = useState<MetaErrorMeta | null>(null);
  const [saveFailure, setSaveFailure] = useState<MetaFailure | null>(null);
  const [wabaSubscription, setWabaSubscription] = useState<WabaSubscription | null>(null);
  const loadedAccountIdRef = useRef<string | null>(null);

  // Meta API state
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [pin, setPin] = useState('');
  const [tokenEdited, setTokenEdited] = useState(false);
  const [verifyEdited, setVerifyEdited] = useState(false);

  // Bridge Mode state
  const [bridgeLabel, setBridgeLabel] = useState('');
  const [bridgeUrl, setBridgeUrl] = useState('');
  const [bridgeSecretInput, setBridgeSecretInput] = useState('');
  const [bridgeSecretEdited, setBridgeSecretEdited] = useState(false);
  const [revealedBridgeSecret, setRevealedBridgeSecret] = useState<string | null>(null);
  const [savingBridge, setSavingBridge] = useState(false);
  const [bridgeQueue, setBridgeQueue] = useState<BridgeQueueState | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [bridgeQr, setBridgeQr] = useState<BridgeQrState | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);
  const [bridgeMigrationRequired, setBridgeMigrationRequired] = useState(false);

  // Bridge simulator state
  const [simPhone, setSimPhone] = useState('+14155550101');
  const [simName, setSimName] = useState('Test Customer');
  const [simText, setSimText] = useState('Hi! Looking for help with my order.');
  const [simulating, setSimulating] = useState(false);

  const [mirrorMedia, setMirrorMedia] = useState(true);
  const [savingMirror, setSavingMirror] = useState(false);

  const isRegistered = Boolean(config?.registered_at);
  const lastRegistrationError = config?.last_registration_error ?? null;

  const [verifyingRegistration, setVerifyingRegistration] = useState(false);
  type RegistrationProbe = {
    live: boolean;
    checks: Record<string, boolean | null>;
    errors?: string[];
    last_registration_error?: string | null;
    registered_at?: string | null;
    subscribed_apps_at?: string | null;
  };
  const [registrationProbe, setRegistrationProbe] =
    useState<RegistrationProbe | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-wacrm-url.workers.dev';
  const webhookUrl = typeof window !== 'undefined' ? `${origin}/api/whatsapp/webhook` : '';

  const fetchBridgeQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const res = await fetch('/api/whatsapp/bridge/queue', { method: 'GET' });
      if (res.ok) {
        const data = (await res.json()) as BridgeQueueState;
        setBridgeQueue(data);
        if (data.migration_required) setBridgeMigrationRequired(true);
      }
    } catch {
      // non-fatal
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  const fetchBridgeQr = useCallback(async (silent = false) => {
    if (!silent) setLoadingQr(true);
    try {
      const res = await fetch('/api/whatsapp/bridge/qr', { method: 'GET' });
      if (res.ok) {
        const data = (await res.json()) as BridgeQrState;
        setBridgeQr(data);
        if (data.migration_required) {
          setBridgeMigrationRequired(true);
        }
      }
    } catch {
      // non-fatal
    } finally {
      if (!silent) setLoadingQr(false);
    }
  }, []);

  const fetchConfig = useCallback(async (acctId: string) => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('whatsapp_config')
        .select('*')
        .eq('account_id', acctId)
        .maybeSingle();

      if (error) {
        console.error('Failed to load config row:', error);
      }

      if (data) {
        const rowMode: WhatsAppConnectionMode =
          data.connection_mode === 'bridge' ? 'bridge' : 'meta_api';
        const isSentinelPhone =
          typeof data.phone_number_id === 'string' &&
          data.phone_number_id.startsWith('bridge_');

        setConfig(data);
        setActiveMode(rowMode);
        setSavedMode(rowMode);
        setPhoneNumberId(isSentinelPhone ? '' : data.phone_number_id || '');
        setWabaId(data.waba_id || '');
        setAccessToken(isSentinelPhone ? '' : MASKED_TOKEN);
        setVerifyToken(data.verify_token ? MASKED_TOKEN : '');
        setVerifyEdited(false);
        setPin('');
        setTokenEdited(isSentinelPhone);
        setMirrorMedia(data.mirror_inbound_media !== false);

        setBridgeLabel(data.bridge_label || '');
        setBridgeUrl(data.bridge_url || '');
        setBridgeSecretInput(data.bridge_secret ? MASKED_TOKEN : '');
        setBridgeSecretEdited(false);
      } else {
        setConfig(null);
        setActiveMode('meta_api');
        setSavedMode('meta_api');
        setPhoneNumberId('');
        setWabaId('');
        setAccessToken('');
        setVerifyToken('');
        setPin('');
        setTokenEdited(false);
        setVerifyEdited(false);
        setMirrorMedia(true);
        setBridgeLabel('');
        setBridgeUrl('');
        setBridgeSecretInput('');
        setBridgeSecretEdited(false);
      }
      setRegistrationProbe(null);

      if (data) {
        try {
          const res = await fetch('/api/whatsapp/config', { method: 'GET' });
          const payload = await res.json();

          if (payload.connected) {
            setConnectionStatus('connected');
            setResetReason(null);
            setStatusMessage('');
            setStatusMeta(null);
            setWabaSubscription(payload.waba_subscription ?? null);
          } else {
            setConnectionStatus('disconnected');
            setResetReason(
              payload.needs_reset
                ? 'token_corrupted'
                : payload.reason === 'meta_api_error'
                  ? 'meta_api_error'
                  : null,
            );
            setStatusMessage(payload.message || '');
            setStatusMeta(payload.meta ?? null);
            setWabaSubscription(null);
          }

          if (payload.bridge_migration_required) {
            setBridgeMigrationRequired(true);
          }

          if (payload.connection_mode === 'bridge' || data.bridge_secret) {
            void fetchBridgeQueue();
            void fetchBridgeQr(true);
          }
        } catch (err) {
          console.error('Health check failed:', err);
          setConnectionStatus('disconnected');
        }
      } else {
        setConnectionStatus('disconnected');
        setResetReason(null);
        setStatusMessage('');
        setStatusMeta(null);
        setWabaSubscription(null);
      }
    } catch (err) {
      console.error('fetchConfig error:', err);
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [supabase, t, fetchBridgeQueue, fetchBridgeQr]);

  useEffect(() => {
    if (authLoading || profileLoading) return;
    if (!user || !accountId) {
      loadedAccountIdRef.current = null;
      setLoading(false);
      return;
    }
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    fetchConfig(accountId);
  }, [authLoading, profileLoading, user?.id, accountId, fetchConfig]);

  useEffect(() => {
    if (activeMode !== 'bridge' || bridgeMigrationRequired) return;
    void fetchBridgeQr(true);
    const id = window.setInterval(() => {
      void fetchBridgeQr(true);
    }, 3500);
    return () => window.clearInterval(id);
  }, [activeMode, bridgeMigrationRequired, fetchBridgeQr]);

  async function handleToggleMirrorMedia(next: boolean) {
    if (!config || !accountId || savingMirror) return;
    const previous = mirrorMedia;
    setMirrorMedia(next);
    setSavingMirror(true);
    try {
      const { error } = await supabase
        .from('whatsapp_config')
        .update({ mirror_inbound_media: next })
        .eq('account_id', accountId);
      if (error) throw new Error(error.message);
      setConfig({ ...config, mirror_inbound_media: next });
    } catch (error) {
      console.error('Failed to update media retention setting:', error);
      setMirrorMedia(previous);
      toast.error(t('mirrorInboundSaveFailed'));
    } finally {
      setSavingMirror(false);
    }
  }

  async function handleSave() {
    if (!phoneNumberId.trim()) {
      toast.error(t('phoneNumberIdRequired'));
      return;
    }
    if (!META_ID_RE.test(phoneNumberId.trim())) {
      toast.error(t('phoneNumberIdNotNumeric'));
      return;
    }
    if (wabaId.trim() && !META_ID_RE.test(wabaId.trim())) {
      toast.error(t('wabaIdNotNumeric'));
      return;
    }
    if (!config && (!accessToken.trim() || !tokenEdited)) {
      toast.error(t('accessTokenRequired'));
      return;
    }

    try {
      setSaving(true);

      const payload: Record<string, unknown> = {
        connection_mode: 'meta_api',
        phone_number_id: phoneNumberId.trim(),
        waba_id: wabaId.trim() || null,
        ...(verifyEdited &&
        verifyToken.trim() &&
        verifyToken.trim() !== MASKED_TOKEN
          ? { verify_token: verifyToken.trim() }
          : {}),
        pin: pin.trim() || null,
      };

      if (tokenEdited && accessToken !== MASKED_TOKEN && accessToken.trim()) {
        payload.access_token = accessToken.trim();
      } else if (config) {
        toast.error(t('reenterAccessToken'));
        setSaving(false);
        return;
      }

      const res = await fetch('/api/whatsapp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        setSaveFailure({
          message: data.error || t('saveFailed'),
          meta: data.meta ?? null,
        });
        toast.error(data.error || t('saveFailed'), { duration: 10000 });
        setSaving(false);
        return;
      }
      setSaveFailure(null);

      if (data.registered === false && data.registration_error) {
        setSaveFailure({
          message: t('savedButRegistrationFailed', { error: data.registration_error }),
          meta: data.meta ?? null,
        });
        toast.error(
          t('savedButRegistrationFailed', { error: data.registration_error }),
          { duration: 12000 },
        );
      } else if (data.registration_skipped) {
        toast.success(t('savedRegistrationSkipped'), { duration: 10000 });
        setPin('');
      } else {
        toast.success(
          data.phone_info?.verified_name
            ? t('liveWithName', { name: data.phone_info.verified_name })
            : t('connectedGeneric'),
        );
        setPin('');
      }

      if (accountId) await fetchConfig(accountId);
    } catch (err) {
      console.error('Save error:', err);
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveBridge(rotateSecret = false) {
    try {
      setSavingBridge(true);
      const payload: Record<string, unknown> = {
        connection_mode: 'bridge',
        bridge_label: bridgeLabel.trim() || null,
        bridge_url: bridgeUrl.trim() || null,
        rotate_secret: rotateSecret,
      };
      if (
        !rotateSecret &&
        bridgeSecretEdited &&
        bridgeSecretInput.trim() &&
        bridgeSecretInput.trim() !== MASKED_TOKEN
      ) {
        payload.bridge_secret = bridgeSecretInput.trim();
      }

      const res = await fetch('/api/whatsapp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || t('saveFailed'));
        return;
      }

      if (data.bridge_secret_plaintext) {
        setRevealedBridgeSecret(data.bridge_secret_plaintext);
      }
      toast.success(t('bridgeSaved'));
      if (accountId) await fetchConfig(accountId);
    } catch (err) {
      console.error('Save bridge error:', err);
      toast.error(t('saveFailed'));
    } finally {
      setSavingBridge(false);
    }
  }

  async function handleSimulateInbound() {
    if (!simPhone.trim() || !simText.trim()) return;
    setSimulating(true);
    try {
      const res = await fetch('/api/whatsapp/bridge/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: simPhone.trim(),
          name: simName.trim() || undefined,
          text: simText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || t('saveFailed'));
        return;
      }
      toast.success(t('bridgeSimSent'));
      void fetchBridgeQueue();
    } catch {
      toast.error(t('connectionTestFailed'));
    } finally {
      setSimulating(false);
    }
  }

  async function handleQueueAction(action: 'retry_failed' | 'retry_one' | 'clear_sent', id?: string) {
    try {
      const res = await fetch('/api/whatsapp/bridge/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id }),
      });
      if (res.ok) {
        void fetchBridgeQueue();
      }
    } catch {
      // ignore
    }
  }

  async function handleTestConnection() {
    try {
      setTesting(true);
      const res = await fetch('/api/whatsapp/config', { method: 'GET' });
      const payload = await res.json();

      if (payload.connected) {
        setConnectionStatus('connected');
        setResetReason(null);
        setStatusMessage('');
        setStatusMeta(null);
        setWabaSubscription(payload.waba_subscription ?? null);
        toast.success(
          payload.phone_info?.verified_name
            ? t('connectedTo', { name: payload.phone_info.verified_name })
            : t('apiConnectionOk')
        );
      } else {
        setConnectionStatus('disconnected');
        setResetReason(
          payload.needs_reset
            ? 'token_corrupted'
            : payload.reason === 'meta_api_error'
              ? 'meta_api_error'
              : null,
        );
        setStatusMessage(payload.message || '');
        setStatusMeta(payload.meta ?? null);
        setWabaSubscription(null);
        toast.error(payload.message || t('apiConnectionFailed'), { duration: 10000 });
      }
    } catch (err) {
      console.error('Test connection error:', err);
      setConnectionStatus('disconnected');
      toast.error(t('connectionTestFailed'));
    } finally {
      setTesting(false);
    }
  }

  async function handleVerifyRegistration() {
    setVerifyingRegistration(true);
    setRegistrationProbe(null);
    try {
      const res = await fetch('/api/whatsapp/config/verify-registration', {
        method: 'GET',
      });
      const data = (await res.json()) as RegistrationProbe;
      setRegistrationProbe(data);
      if (data.live) {
        toast.success(t('fullyWired'));
      } else {
        toast.error(t('notFullyRegistered'), { duration: 8000 });
      }
      if (accountId) await fetchConfig(accountId);
    } catch (err) {
      console.error('verify-registration failed:', err);
      toast.error(t('verifyEndpointUnreachable'));
    } finally {
      setVerifyingRegistration(false);
    }
  }

  async function handleReset() {
    if (!confirm(t('resetConfirm'))) {
      return;
    }

    try {
      setResetting(true);
      const res = await fetch('/api/whatsapp/config', { method: 'DELETE' });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || t('resetFailed'));
        return;
      }

      toast.success(t('resetDone'));
      setConfig(null);
      setActiveMode('meta_api');
      setSavedMode('meta_api');
      setPhoneNumberId('');
      setWabaId('');
      setAccessToken('');
      setVerifyToken('');
      setTokenEdited(false);
      setVerifyEdited(false);
      setBridgeLabel('');
      setBridgeUrl('');
      setBridgeSecretInput('');
      setBridgeSecretEdited(false);
      setRevealedBridgeSecret(null);
      setBridgeQueue(null);
      setConnectionStatus('disconnected');
      setResetReason(null);
      setStatusMessage('');
      setStatusMeta(null);
      setSaveFailure(null);
      setWabaSubscription(null);
    } catch (err) {
      console.error('Reset error:', err);
      toast.error(t('resetFailed'));
    } finally {
      setResetting(false);
    }
  }

  function handleCopyWebhookUrl() {
    navigator.clipboard.writeText(webhookUrl);
    toast.success(t('webhookCopied'));
  }

  const envSnippet = [
    `WACRM_URL=${origin}`,
    `BRIDGE_SECRET=${revealedBridgeSecret || '<your_bridge_secret>'}`,
    `BRIDGE_POLL_MS=1500`,
    `BRIDGE_SEND_DELAY_MS=1200`,
  ].join('\n');

  if (loading) {
    return (
      <section className="animate-in fade-in-50 duration-200">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      </section>
    );
  }

  const showResetBanner = resetReason === 'token_corrupted';

  const renderMetaDetails = (meta: MetaErrorMeta) => (
    <div className="mt-2 space-y-0.5 text-[11px] leading-relaxed text-muted-foreground break-all">
      <p>
        {t('metaErrorStep')}: <code>{meta.step}</code>
        {meta.code !== null && meta.code !== undefined && (
          <>
            {' · '}
            {t('metaErrorCode')}:{' '}
            <code>
              {meta.code}
              {meta.subcode !== null && meta.subcode !== undefined ? `/${meta.subcode}` : ''}
            </code>
          </>
        )}
        {meta.fbtrace_id && (
          <>
            {' · '}
            {t('metaErrorTrace')}: <code>{meta.fbtrace_id}</code>
          </>
        )}
      </p>
      {meta.message && (
        <p>
          {t('metaErrorMessage')}: {meta.message}
        </p>
      )}
      <p>{t('metaErrorDetailsHint')}</p>
    </div>
  );

  const bridgeHeartbeatStatus = bridgeQueue?.bridge_status ?? 'offline';

  return (
    <section className="animate-in fade-in-50 duration-200 space-y-6">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      {/* Connection Mode Switcher (Meta Cloud API vs Bot / Script Bridge) */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t('modeTitle')}</CardTitle>
          <CardDescription>{t('modeDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setActiveMode('meta_api')}
              className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-all ${
                activeMode === 'meta_api'
                  ? 'border-primary bg-primary/8 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:bg-muted/50'
              }`}
            >
              <div
                className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md ${
                  activeMode === 'meta_api'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                <Cloud className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {t('modeMeta')}
                  </span>
                  {savedMode === 'meta_api' && config && (
                    <Badge variant="secondary" className="text-[10px]">
                      Active
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t('modeMetaDesc')}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveMode('bridge');
                if (config) void fetchBridgeQueue();
              }}
              className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-all ${
                activeMode === 'bridge'
                  ? 'border-primary bg-primary/8 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:bg-muted/50'
              }`}
            >
              <div
                className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md ${
                  activeMode === 'bridge'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                <Bot className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {t('modeBridge')}
                  </span>
                  {savedMode === 'bridge' && config && (
                    <Badge variant="secondary" className="text-[10px]">
                      Active
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t('modeBridgeDesc')}
                </p>
              </div>
            </button>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        {/* Main config form */}
        <div className="space-y-6">
          {showResetBanner && (
            <Alert className="bg-amber-950/40 border-amber-600/40">
              <div className="flex items-start gap-3">
                <AlertTriangle className="size-5 text-amber-400 mt-0.5 shrink-0" />
                <div className="flex-1">
                  <AlertTitle className="text-amber-200 mb-1">
                    {t('tokenCorrupted')}
                  </AlertTitle>
                  <AlertDescription className="text-amber-100/80 text-sm">
                    {statusMessage}
                  </AlertDescription>
                  <Button
                    onClick={handleReset}
                    disabled={resetting}
                    size="sm"
                    className="mt-3 bg-amber-600 hover:bg-amber-700 text-white"
                  >
                    {resetting ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        {t('resetting')}
                      </>
                    ) : (
                      <>
                        <RotateCcw className="size-4" />
                        {t('resetConfig')}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </Alert>
          )}

          {activeMode === 'bridge' ? (
            <>
              {bridgeMigrationRequired && (
                <Alert className="bg-amber-950/35 border-amber-600/50">
                  <AlertTriangle className="size-4 text-amber-400" />
                  <AlertTitle className="text-amber-200 text-sm">
                    {t('bridgeMigrationTitle')}
                  </AlertTitle>
                  <AlertDescription className="text-amber-100/80 text-xs mt-1 space-y-3">
                    <p>{t('bridgeMigrationDesc')}</p>
                    <a
                      href="/setup"
                      className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500 transition-colors"
                    >
                      <Zap className="size-3.5" />
                      {t('bridgeMigrationAction')}
                    </a>
                  </AlertDescription>
                </Alert>
              )}

              {/* Live QR Code Pairing Card */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <QrCode className="size-4 text-primary" />
                      <CardTitle className="text-base">{t('bridgeQrTitle')}</CardTitle>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void fetchBridgeQr(false)}
                      disabled={loadingQr}
                    >
                      <RefreshCw className={`size-3.5 ${loadingQr ? 'animate-spin' : ''}`} />
                      {t('bridgeQrRefresh')}
                    </Button>
                  </div>
                  <CardDescription>{t('bridgeQrDesc')}</CardDescription>
                </CardHeader>
                <CardContent>
                  {bridgeQr?.state === 'open' ? (
                    <div className="flex items-center gap-3 rounded-lg border border-emerald-600/40 bg-emerald-950/20 p-4">
                      <CheckCircle2 className="size-6 text-emerald-400 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-emerald-200">
                          {t('bridgeQrConnected')}
                        </p>
                        {(bridgeQr.phone || bridgeQueue?.bridge_label) && (
                          <p className="text-xs font-mono text-emerald-300/80 mt-0.5">
                            {bridgeQr.phone || bridgeQueue?.bridge_label}
                          </p>
                        )}
                      </div>
                    </div>
                  ) : bridgeQr?.qr_svg || bridgeQr?.qr_data_url ? (
                    <div className="flex flex-col items-center gap-3 rounded-lg border border-border bg-muted/30 p-5 text-center">
                      {bridgeQr.qr_svg ? (
                        <div
                          className="rounded-xl bg-white p-3 shadow-sm [&>svg]:h-56 [&>svg]:w-56"
                          dangerouslySetInnerHTML={{ __html: bridgeQr.qr_svg }}
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={bridgeQr.qr_data_url!}
                          alt="WhatsApp Pairing QR Code"
                          className="h-56 w-56 rounded-xl bg-white p-2 shadow-sm"
                        />
                      )}
                      <p className="text-xs text-muted-foreground max-w-sm">
                        {t('bridgeQrScanHint')}
                      </p>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 rounded-lg border border-dashed border-border bg-muted/20 p-4 text-xs text-muted-foreground">
                      <Loader2 className="size-4 animate-spin text-primary shrink-0" />
                      <span>{t('bridgeQrWaiting')}</span>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* No-Terminal 1-Click Cloud Deploy Card */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t('bridgeCloudDeployTitle')}</CardTitle>
                  <CardDescription>{t('bridgeCloudDeployDesc')}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <a
                      href="https://render.com/deploy?repo=https://github.com/Sabwear/wacrm"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
                    >
                      <ExternalLink className="size-3.5" />
                      {t('bridgeDeployRender')}
                    </a>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        navigator.clipboard.writeText(origin);
                        toast.success(t('bridgeUrlCopied'));
                      }}
                    >
                      <Copy className="size-3.5" />
                      {t('bridgeCopyUrl')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const blob = new Blob([envSnippet + '\n'], { type: 'text/plain;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = '.env';
                        a.click();
                        URL.revokeObjectURL(url);
                        toast.success(t('bridgeEnvDownloaded'));
                      }}
                    >
                      <Download className="size-3.5" />
                      {t('bridgeDownloadEnv')}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Bridge Heartbeat Banner */}
              <Alert className="bg-card border-border">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`size-2.5 rounded-full ${
                        bridgeHeartbeatStatus === 'online'
                          ? 'bg-emerald-500'
                          : bridgeHeartbeatStatus === 'standby'
                            ? 'bg-amber-400'
                            : 'bg-muted-foreground/50'
                      }`}
                    />
                    <AlertTitle className="text-foreground mb-0">
                      {bridgeHeartbeatStatus === 'online'
                        ? t('bridgeStatusOnline')
                        : bridgeHeartbeatStatus === 'standby'
                          ? t('bridgeStatusStandby')
                          : t('bridgeStatusOffline')}
                    </AlertTitle>
                  </div>
                  {bridgeQueue?.bridge_label && (
                    <Badge variant="outline" className="font-mono text-xs">
                      {bridgeQueue.bridge_label}
                    </Badge>
                  )}
                </div>
                <AlertDescription className="text-muted-foreground mt-1.5 text-xs">
                  {bridgeQueue?.last_seen_at
                    ? t('bridgeLastSeen', {
                        time: new Date(bridgeQueue.last_seen_at).toLocaleString(),
                      })
                    : t('bridgeNeverSeen')}
                </AlertDescription>
              </Alert>

              {/* Revealed secret banner */}
              {revealedBridgeSecret && (
                <Alert className="border-emerald-600/40 bg-emerald-950/25">
                  <CheckCircle2 className="size-4 text-emerald-400" />
                  <AlertTitle className="text-emerald-200 text-sm">
                    {t('bridgeSecretReveal')}
                  </AlertTitle>
                  <AlertDescription className="mt-2 space-y-2">
                    <div className="flex items-center gap-2">
                      <Input
                        readOnly
                        value={revealedBridgeSecret}
                        className="bg-background/70 font-mono text-xs"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => {
                          navigator.clipboard.writeText(revealedBridgeSecret);
                          toast.success(t('bridgeSecretCopied'));
                        }}
                      >
                        <Copy className="size-4" />
                      </Button>
                    </div>
                  </AlertDescription>
                </Alert>
              )}

              {/* Bridge Credentials */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-foreground">{t('bridgeTitle')}</CardTitle>
                  <CardDescription className="text-muted-foreground">
                    {t('bridgeDesc')}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-muted-foreground">{t('bridgeLabel')}</Label>
                    <Input
                      placeholder={t('bridgeLabelPlaceholder')}
                      value={bridgeLabel}
                      onChange={(e) => setBridgeLabel(e.target.value)}
                      className="bg-muted border-border"
                    />
                    <p className="text-xs text-muted-foreground">{t('bridgeLabelHint')}</p>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-muted-foreground">
                      {t('bridgeUrl')}
                      <span className="ml-1 text-muted-foreground">{t('optional')}</span>
                    </Label>
                    <Input
                      placeholder={t('bridgeUrlPlaceholder')}
                      value={bridgeUrl}
                      onChange={(e) => setBridgeUrl(e.target.value)}
                      className="bg-muted border-border font-mono text-xs"
                    />
                    <p className="text-xs text-muted-foreground">{t('bridgeUrlHint')}</p>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-muted-foreground">{t('bridgeSecret')}</Label>
                    <div className="flex gap-2">
                      <Input
                        placeholder={t('bridgeSecretPlaceholder')}
                        value={bridgeSecretInput}
                        onChange={(e) => {
                          setBridgeSecretInput(e.target.value);
                          setBridgeSecretEdited(true);
                        }}
                        onFocus={() => {
                          if (bridgeSecretInput === MASKED_TOKEN) {
                            setBridgeSecretInput('');
                            setBridgeSecretEdited(true);
                          }
                        }}
                        className="bg-muted border-border font-mono text-xs"
                      />
                      {config?.bridge_secret && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={savingBridge || !canEditSettings}
                          onClick={() => handleSaveBridge(true)}
                        >
                          <RotateCcw className="size-3.5" />
                          {t('bridgeRotateSecret')}
                        </Button>
                      )}
                    </div>
                    {config?.bridge_secret && !bridgeSecretEdited && (
                      <p className="text-xs text-muted-foreground">{t('bridgeSecretSaved')}</p>
                    )}
                  </div>

                  <div className="pt-2 flex flex-wrap gap-3">
                    <Button
                      onClick={() => handleSaveBridge(false)}
                      disabled={savingBridge || !canEditSettings}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground"
                    >
                      {savingBridge ? (
                        <>
                          <Loader2 className="size-4 animate-spin" />
                          {t('saving')}
                        </>
                      ) : (
                        t('bridgeSave')
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Quick .env generator */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-sm font-medium">{t('bridgeEnvTitle')}</CardTitle>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        navigator.clipboard.writeText(envSnippet);
                        toast.success(t('bridgeEnvCopied'));
                      }}
                    >
                      <Copy className="size-3.5" />
                      {t('bridgeCopyEnv')}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <pre className="overflow-x-auto rounded-md border border-border bg-muted/60 p-3 font-mono text-xs text-foreground">
                    {envSnippet}
                  </pre>
                </CardContent>
              </Card>

              {/* Test Inbound Simulator */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-foreground text-base">
                    {t('bridgeSimulatorTitle')}
                  </CardTitle>
                  <CardDescription className="text-muted-foreground">
                    {t('bridgeSimulatorDesc')}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">
                        {t('bridgeSimPhone')}
                      </Label>
                      <Input
                        value={simPhone}
                        onChange={(e) => setSimPhone(e.target.value)}
                        className="bg-muted border-border font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">
                        {t('bridgeSimName')}
                      </Label>
                      <Input
                        value={simName}
                        onChange={(e) => setSimName(e.target.value)}
                        className="bg-muted border-border text-xs"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">
                      {t('bridgeSimMessage')}
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        value={simText}
                        onChange={(e) => setSimText(e.target.value)}
                        className="bg-muted border-border text-sm"
                      />
                      <Button
                        type="button"
                        onClick={handleSimulateInbound}
                        disabled={simulating || !simPhone.trim() || !simText.trim()}
                      >
                        {simulating ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Send className="size-4" />
                        )}
                        {t('bridgeSimSend')}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Outbox Queue Monitor */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">{t('bridgeQueueTitle')}</CardTitle>
                      <CardDescription>{t('bridgeQueueDesc')}</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void fetchBridgeQueue()}
                        disabled={loadingQueue}
                      >
                        <RefreshCw className={`size-3.5 ${loadingQueue ? 'animate-spin' : ''}`} />
                        {t('bridgeQueueRefresh')}
                      </Button>
                      {(bridgeQueue?.counts.failed ?? 0) > 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleQueueAction('retry_failed')}
                        >
                          <RotateCcw className="size-3.5" />
                          {t('bridgeQueueRetryFailed')}
                        </Button>
                      )}
                      {(bridgeQueue?.counts.sent ?? 0) > 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleQueueAction('clear_sent')}
                        >
                          <Trash2 className="size-3.5" />
                          {t('bridgeQueueClearSent')}
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {bridgeQueue && (
                    <div className="flex flex-wrap gap-2 text-xs">
                      <Badge variant="outline">Pending: {bridgeQueue.counts.pending}</Badge>
                      <Badge variant="outline">Claimed: {bridgeQueue.counts.claimed}</Badge>
                      <Badge variant="outline">Sent: {bridgeQueue.counts.sent}</Badge>
                      <Badge variant="outline">Failed: {bridgeQueue.counts.failed}</Badge>
                    </div>
                  )}
                  {!bridgeQueue || bridgeQueue.items.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2">
                      {t('bridgeQueueEmpty')}
                    </p>
                  ) : (
                    <div className="divide-y divide-border rounded-md border border-border">
                      {bridgeQueue.items.slice(0, 10).map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-mono text-foreground truncate">
                              {item.to_target}{' '}
                              <span className="text-muted-foreground">({item.message_type})</span>
                            </p>
                            {item.error_message && (
                              <p className="text-red-400 truncate">{item.error_message}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge
                              variant={
                                item.status === 'sent'
                                  ? 'default'
                                  : item.status === 'failed'
                                    ? 'destructive'
                                    : 'secondary'
                              }
                              className="text-[10px]"
                            >
                              {item.status}
                            </Badge>
                            {item.status === 'failed' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[11px]"
                                onClick={() => void handleQueueAction('retry_one', item.id)}
                              >
                                Retry
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <>
              {/* Last save failed */}
              {saveFailure && (
                <Alert className="bg-red-950/30 border-red-700/50">
                  <div className="flex items-start gap-3">
                    <XCircle className="size-5 text-red-400 mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <AlertTitle className="text-red-200 mb-1">{t('lastSaveFailed')}</AlertTitle>
                      <AlertDescription className="text-red-100/80 text-sm">
                        {saveFailure.message}
                      </AlertDescription>
                      {saveFailure.meta && renderMetaDetails(saveFailure.meta)}
                    </div>
                  </div>
                </Alert>
              )}

              {/* Connection Status */}
              <Alert className="bg-card border-border">
                <div className="flex items-center gap-2">
                  {connectionStatus === 'connected' ? (
                    <CheckCircle2 className="size-4 text-primary" />
                  ) : (
                    <XCircle className="size-4 text-red-500" />
                  )}
                  <AlertTitle className="text-foreground mb-0">
                    {connectionStatus === 'connected' ? t('credentialsValid') : t('notConnected')}
                  </AlertTitle>
                </div>
                <AlertDescription className="text-muted-foreground">
                  {connectionStatus === 'connected'
                    ? t('connectedDesc')
                    : statusMessage || t('notConnectedDesc')}
                </AlertDescription>
                {connectionStatus === 'connected' && wabaSubscription?.checked && (
                  <p
                    className={
                      'mt-1 text-xs ' +
                      (wabaSubscription.subscribed === false
                        ? 'text-amber-300'
                        : 'text-muted-foreground')
                    }
                  >
                    {wabaSubscription.subscribed === false
                      ? t('wabaNotSubscribed')
                      : wabaSubscription.subscribed === true
                        ? t('wabaSubscribed')
                        : wabaSubscription.error}
                  </p>
                )}
                {connectionStatus !== 'connected' && statusMeta && renderMetaDetails(statusMeta)}
              </Alert>

              {/* Registration Status */}
              {config && (
                <Alert
                  className={
                    isRegistered
                      ? 'bg-emerald-950/30 border-emerald-700/50'
                      : 'bg-amber-950/30 border-amber-700/50'
                  }
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      {isRegistered ? (
                        <CheckCircle2 className="size-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="size-4 text-amber-400" />
                      )}
                      <AlertTitle
                        className={'mb-0 ' + (isRegistered ? 'text-emerald-200' : 'text-amber-200')}
                      >
                        {isRegistered ? t('registered') : t('notRegistered')}
                      </AlertTitle>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleVerifyRegistration}
                      disabled={verifyingRegistration}
                      className="border-border bg-transparent text-foreground hover:bg-muted h-7"
                    >
                      {verifyingRegistration ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Zap className="size-3.5" />
                      )}
                      {t('verifyWithMeta')}
                    </Button>
                  </div>
                  <AlertDescription className="text-muted-foreground mt-2 text-xs leading-relaxed">
                    {isRegistered ? (
                      <span
                        dangerouslySetInnerHTML={{
                          __html: t('subscribedSince', {
                            date: config.registered_at
                              ? new Date(config.registered_at).toLocaleString()
                              : t('unknownDate'),
                          }),
                        }}
                      />
                    ) : lastRegistrationError ? (
                      <>
                        {t('lastAttemptFailed')}
                        <span className="text-red-300">&quot;{lastRegistrationError}&quot;</span>.{' '}
                        {t('retryHint')}
                      </>
                    ) : (
                      <>{t('noRegistrationHint')}</>
                    )}
                  </AlertDescription>

                  {registrationProbe && (
                    <div className="mt-3 rounded border border-border bg-card/60 px-3 py-2 space-y-1.5 text-[11px]">
                      <p className="font-medium text-foreground">
                        {t('diagnosticLastRun')}
                        <span className={registrationProbe.live ? 'text-emerald-400' : 'text-amber-400'}>
                          {registrationProbe.live ? t('live') : t('notLive')}
                        </span>
                      </p>
                      <ul className="space-y-0.5 text-muted-foreground">
                        {Object.entries(registrationProbe.checks).map(([k, v]) => (
                          <li key={k} className="flex items-center gap-1.5">
                            {v === true ? (
                              <CheckCircle2 className="size-3 text-emerald-400 shrink-0" />
                            ) : v === false ? (
                              <XCircle className="size-3 text-red-400 shrink-0" />
                            ) : (
                              <span className="size-3 rounded-full border border-border shrink-0" />
                            )}
                            <code className="text-muted-foreground">{k}</code>
                          </li>
                        ))}
                      </ul>
                      {(registrationProbe.errors ?? []).length > 0 && (
                        <ul className="pt-1 space-y-0.5 text-red-300">
                          {registrationProbe.errors?.map((e, i) => (
                            <li key={i}>• {e}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </Alert>
              )}

              {/* Meta API Credentials */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-foreground">{t('apiCredentialsTitle')}</CardTitle>
                  <CardDescription className="text-muted-foreground">
                    {t('apiCredentialsDesc')}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-muted-foreground">{t('phoneNumberId')}</Label>
                    <Input
                      placeholder={t('phoneNumberIdPlaceholder')}
                      value={phoneNumberId}
                      onChange={(e) => setPhoneNumberId(e.target.value)}
                      className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-muted-foreground">{t('wabaId')}</Label>
                    <Input
                      placeholder={t('wabaIdPlaceholder')}
                      value={wabaId}
                      onChange={(e) => setWabaId(e.target.value)}
                      className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-muted-foreground">{t('accessToken')}</Label>
                    <div className="relative">
                      <Input
                        type={showToken ? 'text' : 'password'}
                        placeholder={t('accessTokenPlaceholder')}
                        value={accessToken}
                        onChange={(e) => {
                          setAccessToken(e.target.value);
                          setTokenEdited(true);
                        }}
                        onFocus={() => {
                          if (accessToken === MASKED_TOKEN) {
                            setAccessToken('');
                            setTokenEdited(true);
                          }
                        }}
                        className="bg-muted border-border text-foreground placeholder:text-muted-foreground pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowToken(!showToken)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                      >
                        {showToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                    {config && !tokenEdited && (
                      <p className="text-xs text-muted-foreground">{t('tokenHidden')}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label className="text-muted-foreground">{t('webhookVerifyToken')}</Label>
                    <Input
                      placeholder={t('webhookVerifyTokenPlaceholder')}
                      value={verifyToken}
                      onChange={(e) => {
                        setVerifyToken(e.target.value);
                        setVerifyEdited(true);
                      }}
                      onFocus={() => {
                        if (verifyToken === MASKED_TOKEN) {
                          setVerifyToken('');
                          setVerifyEdited(true);
                        }
                      }}
                      className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                    />
                    <p className="text-xs text-muted-foreground">
                      {config?.verify_token && !verifyEdited
                        ? t('webhookVerifyTokenSaved')
                        : t('webhookVerifyTokenHint')}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-muted-foreground">
                      {t('twoStepPin')}
                      <span className="ml-1 text-muted-foreground">{t('optional')}</span>
                    </Label>
                    <Input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder={t('pinPlaceholder')}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="bg-muted border-border text-foreground placeholder:text-muted-foreground tracking-widest"
                    />
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      <span dangerouslySetInnerHTML={{ __html: t('pinHint') }} />
                    </p>
                  </div>
                </CardContent>
              </Card>

              {/* Webhook URL */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-foreground">{t('webhookTitle')}</CardTitle>
                  <CardDescription className="text-muted-foreground">
                    {t('webhookDesc')}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <Label className="text-muted-foreground">{t('webhookUrl')}</Label>
                    <div className="flex gap-2">
                      <Input
                        readOnly
                        value={webhookUrl}
                        className="bg-muted border-border text-muted-foreground font-mono text-sm"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={handleCopyWebhookUrl}
                        className="shrink-0 border-border text-muted-foreground hover:text-foreground hover:bg-muted"
                      >
                        <Copy className="size-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-3">
                <Button
                  onClick={handleSave}
                  disabled={saving}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground"
                >
                  {saving ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      {t('saving')}
                    </>
                  ) : (
                    t('saveConfig')
                  )}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleTestConnection}
                  disabled={testing || !config}
                  className="border-border text-muted-foreground hover:text-foreground hover:bg-muted"
                >
                  {testing ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      {t('testing')}
                    </>
                  ) : (
                    <>
                      <Zap className="size-4" />
                      {t('testConnection')}
                    </>
                  )}
                </Button>
                {config && (
                  <Button
                    variant="outline"
                    onClick={handleReset}
                    disabled={resetting}
                    className="border-red-900 text-red-400 hover:text-red-300 hover:bg-red-950/40"
                  >
                    {resetting ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        {t('resetting')}
                      </>
                    ) : (
                      <>
                        <RotateCcw className="size-4" />
                        {t('resetConfig')}
                      </>
                    )}
                  </Button>
                )}
              </div>
            </>
          )}

          {/* Shared Attachment Storage */}
          {config && (
            <Card>
              <CardHeader>
                <CardTitle className="text-foreground">{t('mediaTitle')}</CardTitle>
                <CardDescription className="text-muted-foreground">
                  {t('mediaDesc')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                  <div>
                    <p className="text-sm font-medium text-foreground">{t('mirrorInbound')}</p>
                    <p className="text-xs text-muted-foreground">{t('mirrorInboundDesc')}</p>
                    {!mirrorMedia && (
                      <p className="mt-1 text-xs text-amber-600 dark:text-amber-500">
                        {t('mirrorInboundOffWarning')}
                      </p>
                    )}
                  </div>
                  <Switch
                    checked={mirrorMedia}
                    onCheckedChange={handleToggleMirrorMedia}
                    disabled={savingMirror || !canEditSettings}
                    aria-label={t('mirrorInbound')}
                  />
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Setup Instructions Sidebar */}
        <div>
          {activeMode === 'bridge' ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-foreground text-base">{t('bridgeGuideTitle')}</CardTitle>
                <CardDescription className="text-muted-foreground">
                  {t('bridgeGuideDesc')}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm text-muted-foreground">
                <div className="space-y-1">
                  <p className="font-medium text-foreground flex items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">1</span>
                    {t('bridgeStep1')}
                  </p>
                  <p className="pl-7 text-xs">{t('bridgeStep1Desc')}</p>
                </div>
                <div className="space-y-1">
                  <p className="font-medium text-foreground flex items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">2</span>
                    {t('bridgeStep2')}
                  </p>
                  <p className="pl-7 text-xs">{t('bridgeStep2Desc')}</p>
                </div>
                <div className="space-y-1">
                  <p className="font-medium text-foreground flex items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">3</span>
                    {t('bridgeStep3')}
                  </p>
                  <p className="pl-7 text-xs">{t('bridgeStep3Desc')}</p>
                </div>
                <div className="space-y-1">
                  <p className="font-medium text-foreground flex items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">4</span>
                    {t('bridgeStep4')}
                  </p>
                  <p className="pl-7 text-xs">{t('bridgeStep4Desc')}</p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-foreground text-base">{t('setupInstructions')}</CardTitle>
                <CardDescription className="text-muted-foreground">
                  {t('setupInstructionsDesc')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Accordion>
                  <AccordionItem className="border-border">
                    <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                      <span className="flex items-center gap-2">
                        <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">1</span>
                        {t('step1')}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="text-muted-foreground">
                      <ol className="list-decimal list-inside space-y-1 text-sm">
                        <li dangerouslySetInnerHTML={{ __html: t('step1_1') }} />
                        <li>{t('step1_2')}</li>
                        <li>{t('step1_3')}</li>
                        <li>{t('step1_4')}</li>
                      </ol>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem className="border-border">
                    <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                      <span className="flex items-center gap-2">
                        <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">2</span>
                        {t('step2')}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="text-muted-foreground">
                      <ol className="list-decimal list-inside space-y-1 text-sm">
                        <li>{t('step2_1')}</li>
                        <li>{t('step2_2')}</li>
                        <li>{t('step2_3')}</li>
                      </ol>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem className="border-border">
                    <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                      <span className="flex items-center gap-2">
                        <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">3</span>
                        {t('step3')}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="text-muted-foreground">
                      <ol className="list-decimal list-inside space-y-1 text-sm">
                        <li>{t('step3_1')}</li>
                        <li dangerouslySetInnerHTML={{ __html: t.raw('step3_2') }} />
                        <li dangerouslySetInnerHTML={{ __html: t.raw('step3_3') }} />
                        <li dangerouslySetInnerHTML={{ __html: t.raw('step3_4') }} />
                      </ol>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem className="border-border">
                    <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                      <span className="flex items-center gap-2">
                        <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">4</span>
                        {t('step4')}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="text-muted-foreground">
                      <ol className="list-decimal list-inside space-y-1 text-sm">
                        <li>{t('step4_1')}</li>
                        <li>{t('step4_2')}</li>
                        <li dangerouslySetInnerHTML={{ __html: t.raw('step4_3') }} />
                        <li dangerouslySetInnerHTML={{ __html: t.raw('step4_4') }} />
                        <li>{t('step4_5')}</li>
                      </ol>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>

                <div className="mt-4 pt-4 border-t border-border">
                  <a
                    href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-sm text-primary hover:text-primary/80 transition-colors"
                  >
                    <ExternalLink className="size-3.5" />
                    {t('metaDocs')}
                  </a>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </section>
  );
}
