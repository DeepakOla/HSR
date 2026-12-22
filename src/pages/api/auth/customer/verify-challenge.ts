import type { APIRoute } from 'astro';
import {
  hashSha256,
  createCustomerSessionToken,
  CUSTOMER_SESSION_COOKIE_NAME,
} from '../../../../lib/customer-auth';
import { getSessionSecret, isHttpsRequest, sessionConfigurationError } from '../../../../lib/auth';
import { jsonResponse, errorResponse } from '../../../../lib/utils';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { validateOrigin } from '../../../../lib/security';
import { checkRateLimit, limitKey } from '../../../../lib/rate-limit';
import type {
  VerifyCustomerChallengeRequest,
  VerifyCustomerChallengeResponse,
  SharedPhoneProfileSummary,
  ContactPhoneRow,
} from '../../../../types/hsr-contracts';

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'customer-otp-verify'), 20, 60_000)) {
    return errorResponse('Too many verification attempts. Please wait and try again.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) {
    return errorResponse('Database connection unavailable', 500, 'DB_UNAVAILABLE');
  }

  try {
    getSessionSecret(env);
  } catch {
    return sessionConfigurationError(request, env);
  }

  try {
    const body = (await request.json()) as VerifyCustomerChallengeRequest;
    const challengeId = (body.challengeId || '').trim();
    const codeOrToken = (body.codeOrToken || (body as any).code || '').trim();

    const isMagicTokenLookup = !challengeId && codeOrToken.startsWith('hsr_magic_');
    if ((!challengeId && !isMagicTokenLookup) || !codeOrToken) {
      return errorResponse('Challenge ID and verification code are required', 400, 'MISSING_PARAMS');
    }

    const inputHash = await hashSha256(codeOrToken);

    // Look up active challenge (by id or magic token hash for email links)
    const challenge = await env.DB.prepare(
      isMagicTokenLookup
        ? `SELECT * FROM auth_challenges
           WHERE magic_token_hash = ? AND consumed_at IS NULL AND julianday(expires_at) > julianday('now')
           ORDER BY created_at DESC LIMIT 1`
        : `SELECT * FROM auth_challenges
           WHERE id = ? AND consumed_at IS NULL AND julianday(expires_at) > julianday('now')`
    )
      .bind(isMagicTokenLookup ? inputHash : challengeId)
      .first<{
        id: string;
        target_channel: string;
        identifier: string;
        code_hash: string;
        magic_token_hash: string | null;
        attempts: number;
        max_attempts: number;
      }>();

    if (!challenge) {
      return errorResponse('Verification code has expired or is invalid. Please request a new code.', 400, 'CHALLENGE_EXPIRED');
    }

    // Atomically reserve an attempt slot in SQL BEFORE comparing hashes to prevent
    // concurrent brute-force requests from racing past max_attempts.
    const attemptRes = await env.DB.prepare(
      `UPDATE auth_challenges
       SET attempts = attempts + 1
       WHERE id = ?
         AND consumed_at IS NULL
         AND attempts < max_attempts
         AND julianday(expires_at) > julianday('now')`
    )
      .bind(challenge.id)
      .run();

    if ((attemptRes.meta?.changes ?? 0) !== 1) {
      return errorResponse('Too many failed attempts. Please request a new code.', 429, 'MAX_ATTEMPTS_EXCEEDED');
    }

    const isMatch = challenge.code_hash === inputHash || (Boolean(challenge.magic_token_hash) && challenge.magic_token_hash === inputHash);

    if (!isMatch) {
      return errorResponse('Incorrect verification code. Please check and try again.', 400, 'INVALID_CODE');
    }

    const identifier = challenge.identifier;
    const isEmail = identifier.includes('@');

    let phoneRow: ContactPhoneRow | null = null;
    let phoneId: string;
    let phoneE164: string;

    if (!isEmail) {
      phoneE164 = identifier;
      const displayPhone = identifier.replace('+91', '');

      await env.DB.prepare(
        'INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES (?, ?, ?) ON CONFLICT(phone_e164) DO NOTHING'
      )
        .bind(`ph_${crypto.randomUUID()}`, phoneE164, displayPhone)
        .run();

      phoneRow = await env.DB.prepare('SELECT * FROM contact_phones WHERE phone_e164 = ?')
        .bind(phoneE164)
        .first<ContactPhoneRow>();
      if (!phoneRow) {
        return errorResponse('Unable to resolve phone contact record', 500, 'SERVER_ERROR');
      }
      phoneId = phoneRow.id;
    } else {
      // Secure per-email identifier isolation: each customer email receives a unique contact record
      phoneE164 = identifier.toLowerCase();
      const displayPhone = identifier.toLowerCase();

      await env.DB.prepare(
        'INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES (?, ?, ?) ON CONFLICT(phone_e164) DO NOTHING'
      )
        .bind(`ph_${crypto.randomUUID()}`, phoneE164, displayPhone)
        .run();

      phoneRow = await env.DB.prepare('SELECT * FROM contact_phones WHERE phone_e164 = ?')
        .bind(phoneE164)
        .first<ContactPhoneRow>();
      if (!phoneRow) {
        return errorResponse('Unable to resolve email contact record', 500, 'SERVER_ERROR');
      }
      phoneId = phoneRow.id;

      // Check if party already exists with this email and ensure it is linked
      const partyByEmail = await env.DB.prepare(
        'SELECT id, full_name FROM parties WHERE lower(email) = ?'
      )
        .bind(identifier.toLowerCase())
        .first<{ id: string; full_name: string }>();

      if (partyByEmail) {
        await env.DB.prepare(
          'INSERT INTO party_phones (id, party_id, phone_id, relationship_label, is_primary) VALUES (?, ?, ?, ?, 1) ON CONFLICT(party_id, phone_id) DO NOTHING'
        )
          .bind(`pp_${crypto.randomUUID()}`, partyByEmail.id, phoneId, 'SELF')
          .run();
      }
    }

    // Find linked parties via party_phones BEFORE consuming challenge so multi-profile disambiguation can complete
    const linkedProfiles = await env.DB.prepare(
      `SELECT p.id as partyId, p.full_name as fullName, p.party_type as partyType,
              pp.relationship_label as relationshipLabel
       FROM party_phones pp
       JOIN parties p ON p.id = pp.party_id
       WHERE pp.phone_id = ?`
    )
      .bind(phoneId)
      .all<{
        partyId: string;
        fullName: string;
        partyType: string;
        relationshipLabel: string;
      }>();

    const profiles = linkedProfiles.results || [];

    // Check if disambiguation is required (multiple profiles on same phone, no selection made yet)
    if (profiles.length > 1 && !body.selectedPartyId && !body.createNewPartyName) {
      const profileSummaries: SharedPhoneProfileSummary[] = await Promise.all(
        profiles.map(async (p) => {
          const vehicles = await env.DB.prepare(
            `SELECT COALESCE(v.display_reg_no, v.registration_display, '') AS display_reg_no FROM vehicles v
             JOIN party_vehicle_access pva ON pva.vehicle_id = CAST(v.id AS TEXT)
             WHERE pva.party_id = ? LIMIT 3`
          )
            .bind(p.partyId)
            .all<{ display_reg_no: string }>();

          const maskedPlates = (vehicles.results || [])
            .map((v) => {
              const raw = v.display_reg_no || '';
              const parts = raw.split('-');
              if (parts.length >= 4) {
                return `${parts[0]}-${parts[1]}-**-${parts[3]}`;
              }
              return raw;
            })
            .filter(Boolean);

          return {
            partyId: p.partyId,
            fullName: p.fullName,
            partyType: p.partyType as any,
            relationshipLabel: p.relationshipLabel as any,
            maskedVehiclePlates: maskedPlates,
          };
        })
      );

      const disambiguationResponse: VerifyCustomerChallengeResponse = {
        authenticated: false,
        requiresProfileDisambiguation: true,
        sharedPhoneProfiles: profileSummaries,
      };

      return jsonResponse(disambiguationResponse, 200);
    }

    let selectedParty: { id: string; full_name: string; email?: string | null } | null = null;

    if (body.selectedPartyId) {
      const match = profiles.find((p) => p.partyId === body.selectedPartyId);
      if (!match) {
        return errorResponse('Selected profile does not belong to this verified identifier.', 400, 'INVALID_PARTY_SELECTION');
      }
      selectedParty = { id: match.partyId, full_name: match.fullName };
    } else if (profiles.length === 1 && !body.createNewPartyName) {
      selectedParty = { id: profiles[0].partyId, full_name: profiles[0].fullName };
    }

    // Atomically consume the challenge BEFORE mutating/creating a profile or issuing a session cookie
    const consumeRes = await env.DB.prepare(
      `UPDATE auth_challenges
       SET consumed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?
         AND consumed_at IS NULL
         AND attempts <= max_attempts
         AND julianday(expires_at) > julianday('now')`
    )
      .bind(challenge.id)
      .run();

    if ((consumeRes.meta?.changes ?? 0) !== 1) {
      return errorResponse('Verification code has expired or is invalid. Please request a new code.', 400, 'CHALLENGE_EXPIRED');
    }

    // Create new profile if none exists or user explicitly requested "+ Create New Profile"
    if (!selectedParty) {
      const newPartyId = `pty_${crypto.randomUUID()}`;
      const rawPartyName = (body.createNewPartyName || '').trim();
      if (rawPartyName.length > 100) {
        return errorResponse('Profile name must be 100 characters or fewer.', 400, 'INVALID_NAME');
      }
      const newFullName = rawPartyName || (isEmail ? identifier.split('@')[0] : 'Valued Customer');

      await env.DB.prepare(
        'INSERT INTO parties (id, full_name, email, party_type) VALUES (?, ?, ?, ?)'
      )
        .bind(newPartyId, newFullName, isEmail ? identifier : null, 'INDIVIDUAL')
        .run();

      await env.DB.prepare(
        'INSERT INTO party_phones (id, party_id, phone_id, relationship_label, is_primary) VALUES (?, ?, ?, ?, 1)'
      )
        .bind(`pp_${crypto.randomUUID()}`, newPartyId, phoneId, 'SELF')
        .run();

      selectedParty = { id: newPartyId, full_name: newFullName, email: isEmail ? identifier : null };
    }

    // Issue Customer Session Token
    const sessionToken = await createCustomerSessionToken(
      {
        partyId: selectedParty.id,
        fullName: selectedParty.full_name,
        phoneE164,
        email: selectedParty.email ?? null,
      },
      env
    );

    const isHttps = isHttpsRequest(request);
    const secureFlag = isHttps ? '; Secure' : '';
    const cookieHeader = `${CUSTOMER_SESSION_COOKIE_NAME}=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secureFlag}`;

    const responsePayload: VerifyCustomerChallengeResponse = {
      authenticated: true,
      requiresProfileDisambiguation: false,
      session: {
        actorType: 'CUSTOMER',
        partyId: selectedParty.id,
        fullName: selectedParty.full_name,
        phoneE164,
        redirectUrl: '/user/',
      },
    };

    return new Response(JSON.stringify({ success: true, data: responsePayload }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': cookieHeader,
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return errorResponse('Failed to verify authentication code', 500, 'SERVER_ERROR');
  }
};
