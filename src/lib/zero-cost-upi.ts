import { renderSVG } from 'uqr';
import PostalMime from 'postal-mime';

export interface DynamicUpiParams {
  payeeVpa: string;        // pa e.g. 'hsrgreen@icici'
  payeeName: string;       // pn e.g. 'HSR Green Energy'
  amountPaise: number;     // am e.g. 50000 -> 500.00
  transactionRef: string;  // tr e.g. 'HSR-BK-8712'
  note?: string;           // tn e.g. 'CNG Cylinder Hydro Testing Advance'
}

export function buildUpiUri(params: DynamicUpiParams): string {
  const amountInr = (params.amountPaise / 100).toFixed(2);
  const note = encodeURIComponent(params.note || `HSR CNG Test Ref ${params.transactionRef}`);
  const payeeName = encodeURIComponent(params.payeeName);
  
  return `upi://pay?pa=${params.payeeVpa}&pn=${payeeName}&am=${amountInr}&cu=INR&tr=${params.transactionRef}&tn=${note}`;
}

export function generateUpiSvgQr(params: DynamicUpiParams): string {
  const uri = buildUpiUri(params);
  return renderSVG(uri, {
    ecc: 'M',
    border: 2,
  });
}

export interface ParsedBankAlert {
  utrNumber: string;
  amountPaise: number;
  senderVpa?: string;
  senderName?: string;
  referenceId?: string;
  rawSnippet: string;
}

export async function parseBankAlertEmail(rawMimeStream: ReadableStream | ArrayBuffer | string): Promise<ParsedBankAlert | null> {
  const parser = new PostalMime();
  const parsed = await parser.parse(rawMimeStream as any);
  
  const textContent = (parsed.text || '') + ' ' + (parsed.subject || '');
  if (!textContent.trim()) return null;

  // Extract 12-digit NPCI UTR (Unique Transaction Reference)
  // Look for UTR patterns like "UTR: 432109876543", "UPI Ref: 432109876543", "Ref No: 432109876543"
  const utrMatch = textContent.match(/\b(?:UTR|UPI Ref|Ref No|Txn ID|Reference Number)?[:\s-]*(\d{12})\b/i);
  if (!utrMatch || !utrMatch[1]) return null;
  const utrNumber = utrMatch[1];

  // Extract amount in INR
  let amountPaise = 0;
  const amtMatch = textContent.match(/(?:INR|Rs\.?|₹)\s*([0-9,]+(?:\.\d{2})?)/i);
  if (amtMatch && amtMatch[1]) {
    const cleanAmt = parseFloat(amtMatch[1].replace(/,/g, ''));
    if (!isNaN(cleanAmt)) {
      amountPaise = Math.round(cleanAmt * 100);
    }
  }

  // Extract reference token if present (e.g. HSR-...)
  const refMatch = textContent.match(/\b(HSR-[A-Z0-9-]+)\b/i);
  const referenceId = refMatch ? refMatch[1] : undefined;

  // Extract sender VPA if present (e.g. name@bank)
  const vpaMatch = textContent.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9]+)/);
  const senderVpa = vpaMatch ? vpaMatch[1] : undefined;

  return {
    utrNumber,
    amountPaise,
    senderVpa,
    referenceId,
    rawSnippet: textContent.slice(0, 500),
  };
}

export async function resolveExpectedGroupOnlinePaise(
  db: D1Database,
  bookingGroupId: string,
  groupTotalPayablePaise: number
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT
         COUNT(*) AS totalCount,
         COALESCE(SUM(CASE WHEN advance_paise_snapshot IS NOT NULL THEN 1 ELSE 0 END), 0) AS snapshotCount,
         COALESCE(SUM(CASE WHEN COALESCE(advance_paise_snapshot, 0) > 0 THEN advance_paise_snapshot ELSE 0 END), 0) AS advanceSumPaise
       FROM bookings
       WHERE booking_group_id = ?`
    )
    .bind(bookingGroupId)
    .first<{ totalCount: number; snapshotCount: number; advanceSumPaise: number }>();

  const totalCount = Number(row?.totalCount || 0);
  const snapshotCount = Number(row?.snapshotCount || 0);
  // Mixed NULL and non-NULL advance snapshots cannot be safely allocated automatically -> force manual review
  if (snapshotCount > 0 && snapshotCount < totalCount) {
    return -1;
  }
  // Explicit advance_paise_snapshot = 0 means zero online advance is due (never substitute full tariff)
  if (snapshotCount > 0) {
    return Number(row?.advanceSumPaise || 0);
  }
  return Number(groupTotalPayablePaise || 0);
}

/**
 * Builds the SQL eligibility expression verifying a group is still pending,
 * has zero EXPIRED/CANCELLED/NO_SHOW members, has no conflicting UTR ownership in `payments`,
 * and has no prior RECONCILED inbox credit.
 */
export const ELIGIBLE_GROUP_CLAIM_SQL = `EXISTS (
  SELECT 1 FROM booking_groups bg_claim
  WHERE bg_claim.id = ?
    AND bg_claim.payment_status IN ('UNPAID', 'VERIFICATION_PENDING')
    AND NOT EXISTS (
      SELECT 1 FROM bookings b_inact
      WHERE b_inact.booking_group_id = bg_claim.id
        AND b_inact.reservation_state IN ('EXPIRED', 'CANCELLED', 'NO_SHOW')
    )
    AND NOT EXISTS (
      SELECT 1 FROM payments p_own
      WHERE p_own.utr_or_reference = ?
        AND p_own.booking_group_id != bg_claim.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM bank_upi_credits_inbox cr_prev
      WHERE cr_prev.matched_booking_group_id = bg_claim.id
        AND cr_prev.status = 'RECONCILED'
    )
)`;

/**
 * Builds the dependent bookings + booking_groups settlement statements inside the SAME
 * atomic `db.batch()`, executing `bookings` BEFORE setting `booking_groups = 'PAID'`
 * while gating on `bg.payment_status IN ('UNPAID', 'VERIFICATION_PENDING')` AND `creditId` winning.
 */
export function buildCreditGatedSettlementStatements(
  db: D1Database,
  creditId: string,
  groupId: string,
  expectedReconciledPaise: number,
  nowIso: string
): D1PreparedStatement[] {
  const settleBookingsStmt = db
    .prepare(
      `UPDATE bookings
       SET reservation_state = CASE
             WHEN reservation_state IN ('HELD', 'PENDING_VERIFICATION') THEN 'CONFIRMED'
             ELSE reservation_state
           END,
           payment_state = CASE
             WHEN advance_paise_snapshot = 0 THEN payment_state
             ELSE 'ADVANCE_VERIFIED'
           END,
           booking_status = CASE
             WHEN booking_status IN ('HELD', 'PENDING_VERIFICATION', 'PENDING') THEN 'CONFIRMED'
             ELSE booking_status
           END,
           amount_paid_paise = CASE
             WHEN advance_paise_snapshot = 0 THEN amount_paid_paise
             WHEN advance_paise_snapshot IS NOT NULL THEN advance_paise_snapshot
             WHEN (SELECT COUNT(*) FROM bookings b2 WHERE b2.booking_group_id = ?) = 1 THEN ?
             ELSE COALESCE(total_price_paise_snapshot, 0)
           END,
           updated_at = ?
       WHERE booking_group_id = ?
         AND reservation_state NOT IN ('EXPIRED', 'CANCELLED', 'NO_SHOW')
         AND EXISTS (
           SELECT 1 FROM booking_groups bg
           WHERE bg.id = ? AND bg.payment_status IN ('UNPAID', 'VERIFICATION_PENDING')
         )
         AND EXISTS (
           SELECT 1 FROM bank_upi_credits_inbox cr
           WHERE cr.id = ? AND cr.status = 'RECONCILED' AND cr.matched_booking_group_id = ?
         )`
    )
    .bind(groupId, expectedReconciledPaise, nowIso, groupId, groupId, creditId, groupId);

  const claimGroupStmt = db
    .prepare(
      `UPDATE booking_groups
       SET payment_status = 'PAID', updated_at = ?
       WHERE id = ?
         AND payment_status IN ('UNPAID', 'VERIFICATION_PENDING')
         AND EXISTS (
           SELECT 1 FROM bank_upi_credits_inbox cr
           WHERE cr.id = ? AND cr.status = 'RECONCILED' AND cr.matched_booking_group_id = ?
         )`
    )
    .bind(nowIso, groupId, creditId, groupId);

  return [settleBookingsStmt, claimGroupStmt];
}

export interface CreditResolutionResult {
  status: 'UNMATCHED' | 'RECONCILED' | 'MANUAL_REVIEW';
  matchedGroupId: string | null;
  reconciledGroupId: string | null;
  expectedReconciledPaise: number;
}

/**
 * Resolves whether an incoming UPI credit matches a pending booking group
 * strictly via UTR ownership and/or explicit reference + exact expected advance.
 * Never auto-settles on amount alone and routes conflicts or late alerts to MANUAL_REVIEW.
 */
export async function resolveAuthoritativeCreditMatch(
  db: D1Database,
  input: { utrNumber: string; amountPaise: number; referenceId?: string }
): Promise<CreditResolutionResult> {
  // 1. Check UTR ownership in payments independently of group payment_status (fail closed on DB errors)
  const paymentLinksRes = input.utrNumber
    ? await db
        .prepare(
          `SELECT bg.id, bg.payment_status, bg.total_payable_paise
           FROM payments p
           JOIN booking_groups bg ON bg.id = p.booking_group_id
           WHERE p.utr_or_reference = ?
           LIMIT 2`
        )
        .bind(input.utrNumber)
        .all<{ id: string; payment_status: string; total_payable_paise: number }>()
    : { results: [] as Array<{ id: string; payment_status: string; total_payable_paise: number }> };

  const links = paymentLinksRes.results || [];
  if (links.length > 1) {
    return { status: 'MANUAL_REVIEW', matchedGroupId: null, reconciledGroupId: null, expectedReconciledPaise: 0 };
  }

  let refGroup: { id: string; payment_status: string; total_payable_paise: number } | null = null;
  if (input.referenceId) {
    refGroup = await db
      .prepare(
        `SELECT id, payment_status, total_payable_paise
         FROM booking_groups
         WHERE group_reference = ? OR id = ?`
      )
      .bind(input.referenceId, input.referenceId)
      .first<{ id: string; payment_status: string; total_payable_paise: number }>();

    if (!refGroup) {
      return { status: 'MANUAL_REVIEW', matchedGroupId: null, reconciledGroupId: null, expectedReconciledPaise: 0 };
    }
    if (links.length === 1 && links[0].id !== refGroup.id) {
      // Conflicting UTR ownership vs explicit reference token -> require manual review
      return { status: 'MANUAL_REVIEW', matchedGroupId: links[0].id, reconciledGroupId: null, expectedReconciledPaise: 0 };
    }
  }

  const target = links.length === 1 ? links[0] : refGroup;
  if (!target) {
    // Never auto-settle on amount alone; flag matching pending amounts for manual review
    if (input.amountPaise > 0) {
      const pendingAmountMatch = await db
        .prepare(
          `SELECT bg.id
           FROM booking_groups bg
           WHERE bg.payment_status = 'VERIFICATION_PENDING'
             AND (
               COALESCE(
                 (SELECT SUM(CASE WHEN COALESCE(b.advance_paise_snapshot, 0) > 0 THEN b.advance_paise_snapshot ELSE 0 END)
                  FROM bookings b WHERE b.booking_group_id = bg.id),
                 0
               ) = ?
               OR (
                 NOT EXISTS (
                   SELECT 1 FROM bookings b WHERE b.booking_group_id = bg.id AND COALESCE(b.advance_paise_snapshot, 0) > 0
                 )
                 AND bg.total_payable_paise > 0
                 AND bg.total_payable_paise = ?
               )
             )
           LIMIT 1`
        )
        .bind(input.amountPaise, input.amountPaise)
        .first<{ id: string }>();

      if (pendingAmountMatch) {
        return { status: 'MANUAL_REVIEW', matchedGroupId: null, reconciledGroupId: null, expectedReconciledPaise: 0 };
      }
    }
    return { status: 'UNMATCHED', matchedGroupId: null, reconciledGroupId: null, expectedReconciledPaise: 0 };
  }

  if (target.payment_status !== 'UNPAID' && target.payment_status !== 'VERIFICATION_PENDING') {
    return { status: 'MANUAL_REVIEW', matchedGroupId: target.id, reconciledGroupId: null, expectedReconciledPaise: 0 };
  }

  // Prevent late credits from reactivating expired, cancelled, or no-show group members
  const inactiveRow = await db
    .prepare(
      `SELECT COUNT(*) AS blockedCount
       FROM bookings
       WHERE booking_group_id = ?
         AND reservation_state IN ('EXPIRED', 'CANCELLED', 'NO_SHOW')`
    )
    .bind(target.id)
    .first<{ blockedCount: number }>();
  if (Number(inactiveRow?.blockedCount || 0) > 0) {
    return { status: 'MANUAL_REVIEW', matchedGroupId: target.id, reconciledGroupId: null, expectedReconciledPaise: 0 };
  }

  const expectedOnlinePaise = await resolveExpectedGroupOnlinePaise(
    db,
    target.id,
    Number(target.total_payable_paise || 0)
  );
  if (expectedOnlinePaise > 0 && input.amountPaise === expectedOnlinePaise) {
    return {
      status: 'RECONCILED',
      matchedGroupId: target.id,
      reconciledGroupId: target.id,
      expectedReconciledPaise: expectedOnlinePaise,
    };
  }

  return { status: 'MANUAL_REVIEW', matchedGroupId: target.id, reconciledGroupId: null, expectedReconciledPaise: 0 };
}

export async function recordAndAutoReconcileUpiCredit(db: D1Database, alert: ParsedBankAlert): Promise<{ reconciled: boolean; bookingGroupId?: string }> {
  const existing = await db.prepare('SELECT id, status FROM bank_upi_credits_inbox WHERE utr_number = ?')
    .bind(alert.utrNumber)
    .first<{ id: string; status: string }>();

  if (existing) {
    return { reconciled: existing.status === 'RECONCILED' };
  }

  const resolution = await resolveAuthoritativeCreditMatch(db, alert);
  const {
    matchedGroupId,
    reconciledGroupId,
    expectedReconciledPaise,
    status: newStatus,
  } = resolution;

  const creditId = crypto.randomUUID().replace(/-/g, '');
  const now = new Date().toISOString();

  if (reconciledGroupId) {
    const batchResults = await db.batch([
      db.prepare(`
        INSERT INTO bank_upi_credits_inbox (
          id, utr_number, amount_paise, sender_vpa, sender_name, reference_id,
          raw_snippet, status, matched_booking_group_id, matched_at, received_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          CASE WHEN ${ELIGIBLE_GROUP_CLAIM_SQL} THEN 'RECONCILED' ELSE 'MANUAL_REVIEW' END,
          ?,
          CASE WHEN ${ELIGIBLE_GROUP_CLAIM_SQL} THEN ? ELSE NULL END,
          ?
        )
      `).bind(
        creditId,
        alert.utrNumber,
        alert.amountPaise,
        alert.senderVpa || null,
        alert.senderName || null,
        alert.referenceId || null,
        alert.rawSnippet,
        reconciledGroupId,
        alert.utrNumber,
        matchedGroupId,
        reconciledGroupId,
        alert.utrNumber,
        now,
        now
      ),
      ...buildCreditGatedSettlementStatements(db, creditId, reconciledGroupId, expectedReconciledPaise, now),
      db.prepare(`
        INSERT INTO booking_audit_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
        SELECT NULL, 'AUTO_RECONCILED_VIA_BANK_ALERT', 'SYSTEM', 'UPI_INBOX', ?
        WHERE EXISTS (
          SELECT 1 FROM bank_upi_credits_inbox cr
          WHERE cr.id = ? AND cr.status = 'RECONCILED' AND cr.matched_booking_group_id = ?
        )
      `).bind(
        JSON.stringify({ utr: alert.utrNumber, amountPaise: alert.amountPaise, matchedGroupId: reconciledGroupId }),
        creditId,
        reconciledGroupId
      ),
    ]);

    const wonClaim = (batchResults[2]?.meta?.changes ?? 0) === 1;
    return { reconciled: wonClaim, bookingGroupId: wonClaim ? reconciledGroupId : undefined };
  }

  await db.prepare(`
    INSERT INTO bank_upi_credits_inbox (
      id, utr_number, amount_paise, sender_vpa, sender_name, reference_id,
      raw_snippet, status, matched_booking_group_id, matched_at, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).bind(
    creditId,
    alert.utrNumber,
    alert.amountPaise,
    alert.senderVpa || null,
    alert.senderName || null,
    alert.referenceId || null,
    alert.rawSnippet,
    newStatus,
    matchedGroupId,
    now
  ).run();

  return { reconciled: false, bookingGroupId: undefined };
}
