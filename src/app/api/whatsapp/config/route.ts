import { NextResponse } from 'next/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  getSubscribedApps,
  listWabaPhoneNumbers,
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from '@/lib/whatsapp/meta-api'
import {
  explainMetaError,
  metaErrorPayload,
  type MetaConnectStep,
  type MetaErrorContext,
} from '@/lib/whatsapp/meta-error-explain'
import {
  appSubscriptionState,
  describeWabaPhoneMismatch,
  isNumericMetaId,
  phoneNumberBelongsToWaba,
} from '@/lib/whatsapp/waba-pairing'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { resolveVerifyTokenForSave } from '@/lib/whatsapp/verify-token'
import {
  bridgeConfigSentinelPhoneId,
  ensureEncryptedBridgeSecret,
  isBridgeMode,
  isBridgeOnline,
  isSentinelBridgePhoneId,
  resolveConnectionMode,
} from '@/lib/whatsapp/bridge'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import { getSessionUser, resolveProfileAccountId } from '@/lib/auth/session-user'

const t = getT('Api')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _adminClient
}

function metaFailure(err: unknown, step: MetaConnectStep, ctx: MetaErrorContext) {
  const explained = explainMetaError(err, step, ctx)
  console.error(`[whatsapp/config] Meta ${step} failed:`, explained.metaMessage, {
    code: explained.code,
    subcode: explained.subcode,
    fbtrace_id: explained.fbtraceId,
  })
  return NextResponse.json(
    { error: explained.summary, meta: metaErrorPayload(explained) },
    { status: explained.httpStatus },
  )
}

function buildBridgeSummary(config: {
  bridge_url?: string | null
  bridge_secret?: string | null
  bridge_label?: string | null
  bridge_last_seen_at?: string | null
}) {
  return {
    configured: Boolean(config.bridge_secret),
    status: isBridgeOnline(config.bridge_last_seen_at),
    url: config.bridge_url ?? null,
    label: config.bridge_label ?? null,
    last_seen_at: config.bridge_last_seen_at ?? null,
    has_secret: Boolean(config.bridge_secret),
  }
}

/**
 * GET /api/whatsapp/config
 *
 * Checks saved configuration health for either Meta Cloud API mode or
 * Bot / Script Bridge mode. Returns 200 in all non-auth cases.
 */
export async function GET() {
  try {
    const session = await getSessionUser()
    if (!session.ok) return session.response
    const { supabase, user } = session

    const accountId = await resolveProfileAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'no_account',
          message: t('common.profileNotLinked'),
        },
        { status: 200 },
      )
    }

    let bridgeMigrationRequired = false
    let { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select(
        'phone_number_id, waba_id, access_token, status, connection_mode, bridge_url, bridge_secret, bridge_label, bridge_last_seen_at',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    if (
      configError &&
      /PGRST204|42703|does not exist|Could not find/i.test(configError.message)
    ) {
      bridgeMigrationRequired = true
      const fallback = await supabase
        .from('whatsapp_config')
        .select('phone_number_id, waba_id, access_token, status')
        .eq('account_id', accountId)
        .maybeSingle()
      config = fallback.data
        ? {
            ...fallback.data,
            connection_mode: 'meta_api',
            bridge_url: null,
            bridge_secret: null,
            bridge_label: null,
            bridge_last_seen_at: null,
          }
        : null
      configError = fallback.error
    }

    if (configError) {
      console.error('Error fetching whatsapp_config:', configError)
      return NextResponse.json(
        { connected: false, reason: 'db_error', message: t('whatsappConfig.fetchFailed') },
        { status: 200 }
      )
    }

    if (!config) {
      return NextResponse.json(
        {
          connected: false,
          bridge_migration_required: bridgeMigrationRequired,
          reason: 'no_config',
          message: t('whatsappConfig.noConfig'),
        },
        { status: 200 }
      )
    }

    const mode = resolveConnectionMode(config.connection_mode)
    const metaConfigured =
      Boolean(config.phone_number_id) &&
      !isSentinelBridgePhoneId(config.phone_number_id)
    const bridge = buildBridgeSummary(config)

    if (isBridgeMode(config)) {
      if (config.bridge_secret) {
        try {
          decrypt(config.bridge_secret)
        } catch (err) {
          console.error('[whatsapp/config GET] Bridge secret decryption failed:', err)
          return NextResponse.json(
            {
              connected: false,
              connection_mode: mode,
              meta_configured: metaConfigured,
              bridge,
              reason: 'token_corrupted',
              needs_reset: true,
              message: t('whatsappConfig.tokenCorrupted'),
            },
            { status: 200 }
          )
        }
      }

      const displayLabel = config.bridge_label?.trim() || 'WhatsApp Bot Bridge'
      return NextResponse.json({
        connected: config.status === 'connected' && Boolean(config.bridge_secret),
        connection_mode: mode,
        meta_configured: metaConfigured,
        bridge,
        phone_info: {
          id: config.phone_number_id,
          display_phone_number: displayLabel,
          verified_name: displayLabel,
        },
      })
    }

    let accessToken: string
    try {
      accessToken = decrypt(config.access_token)
    } catch (err) {
      console.error('[whatsapp/config GET] Token decryption failed:', err)
      return NextResponse.json(
        {
          connected: false,
          connection_mode: mode,
          meta_configured: metaConfigured,
          bridge,
          reason: 'token_corrupted',
          needs_reset: true,
          message: t('whatsappConfig.tokenCorrupted'),
        },
        { status: 200 }
      )
    }

    let phoneInfo
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId: config.phone_number_id,
        accessToken,
      })
    } catch (err) {
      const explained = explainMetaError(err, 'verify_number', {
        phoneNumberId: config.phone_number_id,
        wabaId: config.waba_id,
      })
      console.error('[whatsapp/config GET] Meta API verification failed:', explained.metaMessage)
      return NextResponse.json(
        {
          connected: false,
          connection_mode: mode,
          meta_configured: metaConfigured,
          bridge,
          reason: 'meta_api_error',
          message: explained.summary,
          meta: metaErrorPayload(explained),
        },
        { status: 200 }
      )
    }

    let wabaSubscription: {
      checked: boolean
      subscribed: boolean | null
      app_id_match: boolean | null
      error?: string
    } = { checked: false, subscribed: null, app_id_match: null }
    if (config.waba_id) {
      try {
        const subs = await getSubscribedApps({ wabaId: config.waba_id, accessToken })
        const state = appSubscriptionState(subs, process.env.META_APP_ID)
        wabaSubscription = {
          checked: true,
          subscribed: state.subscribed,
          app_id_match: state.appIdMatch,
        }
      } catch (err) {
        const explained = explainMetaError(err, 'subscribed_apps', { wabaId: config.waba_id })
        wabaSubscription = {
          checked: true,
          subscribed: null,
          app_id_match: null,
          error: explained.summary,
        }
      }
    }

    return NextResponse.json({
      connected: true,
      connection_mode: mode,
      meta_configured: metaConfigured,
      bridge_migration_required: bridgeMigrationRequired,
      bridge,
      phone_info: phoneInfo,
      waba_subscription: wabaSubscription,
    })
  } catch (error) {
    console.error('Error in WhatsApp config GET:', error)
    return NextResponse.json(
      { connected: false, reason: 'unknown', message: t('common.internalServerError') },
      { status: 500 }
    )
  }
}

/**
 * POST /api/whatsapp/config
 *
 * Saves either Meta Cloud API credentials or Bot/Script Bridge settings.
 * Switching modes preserves the other mode's credentials on the same row.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json()
    const connectionMode = resolveConnectionMode(body?.connection_mode)

    if (connectionMode === 'bridge') {
      const rawUrl = typeof body.bridge_url === 'string' ? body.bridge_url.trim() : ''
      const rawLabel = typeof body.bridge_label === 'string' ? body.bridge_label.trim() : ''
      const rawSecret = typeof body.bridge_secret === 'string' ? body.bridge_secret.trim() : ''
      const rotateSecret = body.rotate_secret === true

      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl)
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return NextResponse.json(
              { error: 'Bridge URL must start with http:// or https://' },
              { status: 400 }
            )
          }
        } catch {
          return NextResponse.json(
            { error: 'Invalid Bridge Webhook URL format' },
            { status: 400 }
          )
        }
      }

      const { data: existing } = await supabase
        .from('whatsapp_config')
        .select('id, phone_number_id, access_token, bridge_secret')
        .eq('account_id', accountId)
        .maybeSingle()

      let secretInfo: { encrypted: string; rotated: boolean; plaintext: string | null }
      try {
        secretInfo = ensureEncryptedBridgeSecret(
          rotateSecret ? undefined : rawSecret,
          rotateSecret ? null : existing?.bridge_secret,
        )
      } catch (err) {
        console.error('Bridge secret encryption failed:', err)
        return NextResponse.json(
          { error: t('whatsappConfig.encryptFailed') },
          { status: 500 }
        )
      }

      const nowIso = new Date().toISOString()

      if (existing) {
        const { error: updateError } = await supabaseAdmin()
          .from('whatsapp_config')
          .update({
            connection_mode: 'bridge',
            bridge_url: rawUrl || null,
            bridge_secret: secretInfo.encrypted,
            bridge_label: rawLabel || null,
            status: 'connected',
            connected_at: nowIso,
            updated_at: nowIso,
          })
          .eq('account_id', accountId)

        if (updateError) {
          console.error('Error updating bridge config:', updateError)
          return NextResponse.json(
            { error: t('whatsappConfig.updateFailed') },
            { status: 500 }
          )
        }
      } else {
        const { error: insertError } = await supabaseAdmin()
          .from('whatsapp_config')
          .insert({
            account_id: accountId,
            user_id: userId,
            phone_number_id: bridgeConfigSentinelPhoneId(accountId),
            access_token: encrypt('bridge-only'),
            connection_mode: 'bridge',
            bridge_url: rawUrl || null,
            bridge_secret: secretInfo.encrypted,
            bridge_label: rawLabel || null,
            status: 'connected',
            connected_at: nowIso,
            updated_at: nowIso,
          })

        if (insertError) {
          console.error('Error inserting bridge config:', insertError)
          return NextResponse.json(
            { error: t('whatsappConfig.saveFailed') },
            { status: 500 }
          )
        }
      }

      return NextResponse.json({
        success: true,
        saved: true,
        connection_mode: 'bridge',
        bridge_secret_plaintext: secretInfo.plaintext,
        bridge: {
          configured: true,
          url: rawUrl || null,
          label: rawLabel || null,
          has_secret: true,
        },
      })
    }

    const { phone_number_id, waba_id, access_token, verify_token, pin } = body

    if (!access_token || !phone_number_id) {
      return NextResponse.json(
        { error: t('whatsappConfig.credentialsRequired') },
        { status: 400 }
      )
    }

    if (!isNumericMetaId(phone_number_id)) {
      return NextResponse.json(
        {
          error: t('whatsappConfig.phoneIdDigits'),
          field: 'phone_number_id',
        },
        { status: 400 }
      )
    }
    if (waba_id !== undefined && waba_id !== null && waba_id !== '' && !isNumericMetaId(waba_id)) {
      return NextResponse.json(
        {
          error: t('whatsappConfig.wabaIdDigits'),
          field: 'waba_id',
        },
        { status: 400 }
      )
    }
    const metaCtx: MetaErrorContext = { phoneNumberId: phone_number_id, wabaId: waba_id || null }

    if (pin !== undefined && pin !== null && pin !== '') {
      if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
        return NextResponse.json(
          { error: t('whatsappConfig.pinDigits') },
          { status: 400 }
        )
      }
    }

    const { data: claimed, error: claimedError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('account_id')
      .eq('phone_number_id', phone_number_id)
      .neq('account_id', accountId)
      .maybeSingle()

    if (claimedError) {
      console.error('Error checking phone_number_id ownership:', claimedError)
      return NextResponse.json(
        { error: t('whatsappConfig.validateFailed') },
        { status: 500 }
      )
    }

    if (claimed) {
      return NextResponse.json(
        { error: t('whatsappConfig.numberLinkedElsewhere') },
        { status: 409 }
      )
    }

    let phoneInfo
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId: phone_number_id,
        accessToken: access_token,
      })
    } catch (err) {
      return metaFailure(err, 'verify_number', metaCtx)
    }

    if (waba_id) {
      let wabaNumbers
      try {
        wabaNumbers = await listWabaPhoneNumbers({
          wabaId: waba_id,
          accessToken: access_token,
        })
      } catch (err) {
        return metaFailure(err, 'waba_phone_numbers', metaCtx)
      }
      if (!phoneNumberBelongsToWaba(wabaNumbers, phone_number_id)) {
        return NextResponse.json(
          {
            error: describeWabaPhoneMismatch(wabaNumbers, phone_number_id, waba_id),
            field: 'waba_id',
            meta: {
              code: null,
              subcode: null,
              fbtrace_id: null,
              step: 'waba_phone_numbers',
              field: 'waba_id',
              message: 'phone_number_id is not listed under waba_id',
            },
          },
          { status: 400 }
        )
      }
    }

    const { data: existing } = await supabase
      .from('whatsapp_config')
      .select('id, registered_at, phone_number_id, verify_token')
      .eq('account_id', accountId)
      .maybeSingle()

    let encryptedAccessToken: string
    let encryptedVerifyToken: string | null
    try {
      encryptedAccessToken = encrypt(access_token)
      encryptedVerifyToken = resolveVerifyTokenForSave(
        verify_token,
        existing?.verify_token ?? null
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown encryption error'
      console.error('Encryption failed:', message)
      return NextResponse.json(
        { error: t('whatsappConfig.encryptFailed') },
        { status: 500 }
      )
    }

    const sameNumber =
      existing?.phone_number_id === phone_number_id &&
      existing?.registered_at != null

    let registeredAt: string | null = sameNumber ? existing.registered_at : null
    let registrationError: string | null = null
    let registrationMeta: ReturnType<typeof metaErrorPayload> | null = null
    let registrationSkipped = false

    const needsRegistration = !sameNumber || (typeof pin === 'string' && pin.length > 0)
    if (needsRegistration) {
      if (!pin) {
        registrationSkipped = true
      } else {
        try {
          await registerPhoneNumber({
            phoneNumberId: phone_number_id,
            accessToken: access_token,
            pin,
          })
          registeredAt = new Date().toISOString()
        } catch (err) {
          const explained = explainMetaError(err, 'register', metaCtx)
          registrationError = explained.summary
          registrationMeta = metaErrorPayload(explained)
          console.error('Phone number /register failed:', explained.metaMessage, registrationMeta)
        }
      }
    }

    let subscribedAppsAt: string | null = null
    if (waba_id) {
      try {
        await subscribeWabaToApp({
          wabaId: waba_id,
          accessToken: access_token,
        })
        subscribedAppsAt = new Date().toISOString()
      } catch (err) {
        return metaFailure(err, 'subscribe_waba', metaCtx)
      }
    }

    const baseRow = {
      connection_mode: 'meta_api',
      phone_number_id,
      waba_id: waba_id || null,
      access_token: encryptedAccessToken,
      verify_token: encryptedVerifyToken,
      status: registrationError ? 'disconnected' : 'connected',
      connected_at: registrationError ? null : new Date().toISOString(),
      registered_at: registrationError ? null : registeredAt,
      subscribed_apps_at: subscribedAppsAt ?? null,
      last_registration_error: registrationError,
      updated_at: new Date().toISOString(),
    }

    if (existing) {
      const { error: updateError } = await supabaseAdmin()
        .from('whatsapp_config')
        .update(baseRow)
        .eq('account_id', accountId)

      if (updateError) {
        console.error('Error updating whatsapp_config:', updateError)
        return NextResponse.json(
          { error: t('whatsappConfig.updateFailed') },
          { status: 500 }
        )
      }
    } else {
      const { error: insertError } = await supabaseAdmin()
        .from('whatsapp_config')
        .insert({
          account_id: accountId,
          user_id: userId,
          ...baseRow,
        })

      if (insertError) {
        console.error('Error inserting whatsapp_config:', insertError)
        return NextResponse.json(
          { error: t('whatsappConfig.saveFailed') },
          { status: 500 }
        )
      }
    }

    if (registrationError) {
      return NextResponse.json({
        success: false,
        saved: true,
        registered: false,
        registration_error: registrationError,
        error: registrationError,
        meta: registrationMeta,
        phone_info: phoneInfo,
      })
    }

    return NextResponse.json({
      success: true,
      saved: true,
      connection_mode: 'meta_api',
      registered: registeredAt != null,
      registration_skipped: registrationSkipped,
      phone_info: phoneInfo,
    })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in WhatsApp config POST:', error)
    return NextResponse.json({ error: t('common.internalServerError') }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')

    const { error: deleteError } = await supabase
      .from('whatsapp_config')
      .delete()
      .eq('account_id', accountId)

    if (deleteError) {
      console.error('Error deleting whatsapp_config:', deleteError)
      return NextResponse.json(
        { error: t('whatsappConfig.deleteFailed') },
        { status: 500 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in WhatsApp config DELETE:', error)
    return NextResponse.json({ error: t('common.internalServerError') }, { status: 500 })
  }
}
