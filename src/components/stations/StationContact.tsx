import {
  directionsHref,
  pricingSelection,
  stationDetailsHref,
  type ContactStation,
} from '../../lib/contact-links';
import { createPortal } from 'react-dom';
import { onlineCount } from '../../lib/booking-policy';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck, MapPin, MessageCircle, Pencil, Phone, X } from 'lucide-react';
import { buildPublicWhatsAppUrl, buildStationWhatsAppEnquiryMessage } from '../../lib/crm-refs';
import './StationContact.css';

export type OutboundChannel = 'CALL' | 'WHATSAPP' | 'DIRECTIONS' | 'BOOK_NOW';

type Props = {
  id: string;
  name: string;
  listed: boolean;
  canBook?: boolean;
  bookHref?: string | null;
  onBook?: () => void;
  vehicle: string;
  count: number;
  prefillContext?: boolean;
  desk: string;
  deskPhone?: string;
  hi: boolean;
  refCode: string;
  rates?: Record<string, number | null>;
  directions?: string | null;
  siteKey?: string | null;
  row?: boolean;
  track?: (channel: OutboundChannel, ref: string) => void;
};

type NumberPair = { phone: string; whatsapp: string };

function sendOutboundBeacon(stationId: string, refCode: string, channel: OutboundChannel, vehicleFilter: string) {
  const payload = JSON.stringify({
    stationId,
    refCode,
    channel,
    vehicleFilter,
    pagePath: typeof location !== 'undefined' ? location.pathname : '/',
  });
  try {
    if (navigator.sendBeacon?.('/api/public/track-outbound/', new Blob([payload], { type: 'application/json' }))) {
      return;
    }
    void fetch('/api/public/track-outbound/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Best-effort analytics should never block navigation.
  }
}

function cleanTelHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return trimmed.startsWith('+') ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
}

function ContactDialog({
  context,
  onClose,
  trigger,
}: {
  context: Props;
  onClose: () => void;
  trigger: HTMLElement | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const {
    id,
    name,
    listed,
    canBook,
    bookHref,
    onBook,
    vehicle,
    count,
    prefillContext,
    desk,
    deskPhone = '+919910055355',
    hi,
    refCode,
    directions,
    track,
  } = context;

  const isPartnerBookable = !listed && Boolean(canBook ?? (bookHref || onBook)) && onlineCount(count);
  const resolvedBookHref =
    bookHref ||
    (isPartnerBookable && !onBook
      ? `/book/${encodeURIComponent(id)}/?vehicle=${encodeURIComponent(vehicle || 'CAR')}&cylinders=${Math.max(1, count || 1)}${hi ? '&lang=hi' : ''}`
      : null);
  const directionsUrl = directionsHref(directions);
  const resolvedDeskPhone = cleanTelHref(deskPhone) || '+919910055355';
  const detailsUrl = stationDetailsHref(id, vehicle || 'CAR', Math.max(1, count || 1), hi);

  const [loadingNumbers, setLoadingNumbers] = useState(listed);
  const [numbers, setNumbers] = useState<NumberPair | null>(null);
  const [editingMsg, setEditingMsg] = useState(false);

  const defaultMessage = useMemo(
    () =>
      buildStationWhatsAppEnquiryMessage({
        stationName: name,
        vehicleLabel: vehicle,
        cylinderCount: count,
        includeVehicleContext: Boolean(prefillContext),
        mode: listed ? 'LISTED_ONLY' : 'PARTNER',
        refCode,
        hindi: hi,
      }),
    [name, vehicle, count, prefillContext, listed, refCode, hi],
  );
  const [draftMsg, setDraftMsg] = useState<string | null>(null);
  const activeMessage = draftMsg ?? defaultMessage;
  const previewLine = activeMessage.split('\n')[0] || activeMessage;

  useEffect(() => {
    if (!listed) {
      setLoadingNumbers(false);
      setNumbers(null);
      return;
    }
    const ctrl = new AbortController();
    setLoadingNumbers(true);
    fetch('/api/public/station-contact/?id=' + encodeURIComponent(id), { signal: ctrl.signal })
      .then((res) => (res.ok ? (res.json() as Promise<NumberPair>) : { phone: '', whatsapp: '' }))
      .then((data) => {
        if (!ctrl.signal.aborted) {
          setNumbers({
            phone: String(data?.phone || '').trim(),
            whatsapp: String(data?.whatsapp || '').trim(),
          });
          setLoadingNumbers(false);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setNumbers({ phone: '', whatsapp: '' });
          setLoadingNumbers(false);
        }
      });
    return () => ctrl.abort();
  }, [id, listed]);

  useLayoutEffect(() => {
    const node = dialog.current!;
    const sheet = trigger?.closest<HTMLDialogElement>('dialog.station-sheet,dialog.checkout-dialog');
    const scroll = sheet?.querySelector('.pane-body');
    const top = scroll?.scrollTop || 0;
    sheet?.close();
    node.showModal();
    node.focus({ preventScroll: true });
    window.dispatchEvent(new CustomEvent('hsr:overlay-change', { detail: { open: true } }));
    return () => {
      node.close();
      if (sheet?.isConnected && !sheet.open) {
        sheet.showModal();
        if (scroll) scroll.scrollTop = top;
      }
      trigger?.focus({ preventScroll: true });
      window.dispatchEvent(
        new CustomEvent('hsr:overlay-change', {
          detail: {
            open: Boolean(document.querySelector('.station-sheet[open],.checkout-dialog[open],.station-pane')),
          },
        }),
      );
    };
  }, [trigger]);

  function trackOutbound(channel: OutboundChannel) {
    if (track) track(channel, refCode);
    else sendOutboundBeacon(id, refCode, channel, vehicle || 'CAR');
  }

  const stationPhoneHref = listed ? cleanTelHref(numbers?.phone || '') : resolvedDeskPhone;
  const stationWaUrl = listed && numbers?.whatsapp ? buildPublicWhatsAppUrl(numbers.whatsapp, activeMessage) : null;
  const deskWaUrl = buildPublicWhatsAppUrl(desk, activeMessage);

  return createPortal(
    <dialog
      id="pricing-contact-dialog"
      className="contact-dialog"
      tabIndex={-1}
      aria-labelledby="pc-title"
      aria-describedby="pc-subtitle"
      ref={dialog}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          e.preventDefault();
          onClose();
        }
      }}
    >
      <header className="contact-dialog-head">
        <div className="contact-head-text">
          <h2 id="pc-title">{hi ? `${name} से संपर्क करें` : `Contact ${name}`}</h2>
          <p id="pc-subtitle" className="contact-subtitle">
            {isPartnerBookable
              ? hi
                ? 'सत्यापित बुकिंग पार्टनर'
                : 'Verified booking partner'
              : !listed
                ? hi
                  ? 'पार्टनर केंद्र · HSR डेस्क सहायता'
                  : 'Partner centre · HSR Desk support'
                : hi
                  ? 'सूचीबद्ध केंद्र · सीधा संपर्क'
                  : 'Listed centre · Direct contact'}
          </p>
        </div>
        <button id="pc-close" type="button" onClick={onClose} aria-label={hi ? 'बंद करें' : 'Close'}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div className="contact-dialog-body">
        <div className="contact-actions-list">
          {isPartnerBookable &&
            (onBook ? (
              <button
                type="button"
                className="contact-action is-book"
                onClick={() => {
                  trackOutbound('BOOK_NOW');
                  onClose();
                  onBook();
                }}
              >
                <span className="contact-action-icon" aria-hidden="true">
                  <CalendarCheck size={18} />
                </span>
                <span className="contact-action-text">
                  <strong>{hi ? 'स्लॉट बुक करें' : 'Book Slot'}</strong>
                  <span>{hi ? 'तुरंत ऑनलाइन बुकिंग' : 'Instant online booking'}</span>
                </span>
              </button>
            ) : resolvedBookHref ? (
              <a
                className="contact-action is-book"
                href={resolvedBookHref}
                onClick={() => trackOutbound('BOOK_NOW')}
              >
                <span className="contact-action-icon" aria-hidden="true">
                  <CalendarCheck size={18} />
                </span>
                <span className="contact-action-text">
                  <strong>{hi ? 'स्लॉट बुक करें' : 'Book Slot'}</strong>
                  <span>{hi ? 'तुरंत ऑनलाइन बुकिंग' : 'Instant online booking'}</span>
                </span>
              </a>
            ) : null)}

          {listed &&
            (loadingNumbers ? (
              <button type="button" className="contact-action is-tonal is-unavailable" disabled>
                <span className="contact-action-icon" aria-hidden="true">
                  <MessageCircle size={18} />
                </span>
                <span className="contact-action-text">
                  <strong>{hi ? 'WhatsApp केंद्र' : 'WhatsApp Station'}</strong>
                  <span>{hi ? 'नंबर जाँच रहे हैं…' : 'Ask station directly'}</span>
                </span>
              </button>
            ) : stationWaUrl ? (
              <a
                className="contact-action is-tonal"
                href={stationWaUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() => trackOutbound('WHATSAPP')}
              >
                <span className="contact-action-icon" aria-hidden="true">
                  <MessageCircle size={18} />
                </span>
                <span className="contact-action-text">
                  <strong>{hi ? 'WhatsApp केंद्र' : 'WhatsApp Station'}</strong>
                  <span>{hi ? 'सीधे केंद्र से पूछें' : 'Ask station directly'}</span>
                </span>
              </a>
            ) : (
              <div className="contact-action is-unavailable" aria-disabled="true">
                <span className="contact-action-icon" aria-hidden="true">
                  <MessageCircle size={18} />
                </span>
                <span className="contact-action-text">
                  <strong>{hi ? 'WhatsApp केंद्र' : 'WhatsApp Station'}</strong>
                  <span>{hi ? 'WhatsApp नंबर उपलब्ध नहीं' : 'Station WhatsApp unavailable'}</span>
                </span>
              </div>
            ))}

          <a
            className="contact-action is-tonal"
            href={deskWaUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackOutbound('WHATSAPP')}
          >
            <span className="contact-action-icon" aria-hidden="true">
              <MessageCircle size={18} />
            </span>
            <span className="contact-action-text">
              <strong>{hi ? 'WhatsApp HSR डेस्क' : 'WhatsApp HSR Desk'}</strong>
              <span>{hi ? 'HSR बुकिंग सहायता' : 'HSR booking support'}</span>
            </span>
          </a>

          {listed && loadingNumbers ? (
            <button type="button" className="contact-action is-tonal is-unavailable" disabled>
              <span className="contact-action-icon" aria-hidden="true">
                <Phone size={18} />
              </span>
              <span className="contact-action-text">
                <strong>{hi ? 'केंद्र को कॉल करें' : 'Call Station'}</strong>
                <span>{hi ? 'नंबर लोड हो रहा है…' : 'Checking station phone…'}</span>
              </span>
            </button>
          ) : stationPhoneHref ? (
            <a
              className="contact-action is-tonal"
              href={'tel:' + stationPhoneHref}
              onClick={() => trackOutbound('CALL')}
            >
              <span className="contact-action-icon" aria-hidden="true">
                <Phone size={18} />
              </span>
              <span className="contact-action-text">
                <strong>
                  {listed
                    ? hi
                      ? 'केंद्र को कॉल करें'
                      : 'Call Station'
                    : hi
                      ? 'HSR डेस्क को कॉल करें'
                      : 'Call HSR Desk'}
                </strong>
                <span>{listed ? numbers?.phone || stationPhoneHref : resolvedDeskPhone}</span>
              </span>
            </a>
          ) : (
            <div className="contact-action is-unavailable" aria-disabled="true">
              <span className="contact-action-icon" aria-hidden="true">
                <Phone size={18} />
              </span>
              <span className="contact-action-text">
                <strong>{hi ? 'केंद्र को कॉल करें' : 'Call Station'}</strong>
                <span>{hi ? 'सीधा नंबर उपलब्ध नहीं' : 'Station number unavailable'}</span>
              </span>
            </div>
          )}

          {directionsUrl && (
            <a
              className="contact-action is-tonal"
              href={directionsUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => trackOutbound('DIRECTIONS')}
            >
              <span className="contact-action-icon" aria-hidden="true">
                <MapPin size={18} />
              </span>
              <span className="contact-action-text">
                <strong>{hi ? 'रास्ता देखें' : 'Directions'}</strong>
                <span>{hi ? 'Google Maps लोकेशन' : 'Google Maps workshop pin'}</span>
              </span>
            </a>
          )}
        </div>

        <div className="contact-wa-preview">
          <div className="contact-wa-preview-bar">
            <span className="contact-wa-label">{hi ? 'WhatsApp संदेश' : 'WhatsApp preview'}</span>
            <button
              type="button"
              className="contact-wa-edit-btn"
              aria-expanded={editingMsg}
              onClick={() => setEditingMsg((prev) => !prev)}
            >
              <Pencil size={13} aria-hidden="true" />
              {editingMsg ? (hi ? 'पूर्ण' : 'Done') : hi ? 'बदलें' : 'Edit'}
            </button>
          </div>
          {editingMsg ? (
            <textarea
              className="contact-wa-editor"
              rows={2}
              maxLength={400}
              value={activeMessage}
              onChange={(e) => setDraftMsg(e.target.value)}
              aria-label={hi ? 'WhatsApp संदेश बदलें' : 'Edit WhatsApp message'}
            />
          ) : (
            <p className="contact-wa-snippet" title={activeMessage}>
              {previewLine}
            </p>
          )}
        </div>

        <footer className="contact-dialog-foot">
          <span>{hi ? 'पूछताछ से स्लॉट बुक नहीं होता।' : 'An enquiry does not reserve a slot.'}</span>
          <span className="contact-foot-links">
            {detailsUrl && <a href={detailsUrl}>{hi ? 'केंद्र पृष्ठ' : 'Full page'}</a>}
            <a href={'mailto:contact@hsrcng.app?subject=' + encodeURIComponent(name)}>
              {hi ? 'सुधार बताएँ' : 'Report info'}
            </a>
          </span>
        </footer>
      </div>
    </dialog>,
    document.body,
  );
}

export function StationContact(props: Props) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const { hi, row } = props;
  if (props.count > 12) {
    const params = new URLSearchParams({station:props.id,vehicle:props.vehicle,cylinders:String(props.count)});
    return <a className="hsr-btn-contact" href={(hi ? '/hi/contact/?' : '/contact/?') + params}>
      {hi ? 'एचएसआर डेस्क' : 'HSR Desk'}
    </a>;
  }
  return (
    <div className={row ? 'contact-links is-row' : 'contact-links'}>
      <button
        type="button"
        className="hsr-btn-contact"
        aria-haspopup="dialog"
        onClick={(e) => {
          e.stopPropagation();
          setTrigger(e.currentTarget);
        }}
      >
        {hi ? 'संपर्क' : 'Contact'}
      </button>
      {trigger && <ContactDialog context={props} onClose={() => setTrigger(null)} trigger={trigger} />}
    </div>
  );
}

type PricingProps = Pick<Props, 'desk' | 'deskPhone' | 'hi' | 'siteKey' | 'refCode'> & {
  stations: ContactStation[];
};
type ContactEvent = {
  trigger: unknown;
  vehicle: unknown;
  count: unknown;
  prefillContext?: unknown;
};

export function PricingContact({ desk, deskPhone, hi, siteKey, stations, refCode }: PricingProps) {
  const [active, setActive] = useState<{ context: Props; trigger: HTMLElement } | null>(null);
  useEffect(() => {
    function open(e: Event) {
      const detail = (e as CustomEvent<ContactEvent>).detail;
      const trigger = detail?.trigger;
      if (!(trigger instanceof HTMLButtonElement) || !trigger.matches('.pricing-contact-btn')) return;
      const context = pricingSelection(stations, trigger.dataset.stId, detail.vehicle, detail.count);
      if (!context) return;
      setActive({
        trigger,
        context: {
          ...context,
          prefillContext: Boolean(detail.prefillContext),
          refCode,
          hi,
          desk,
          deskPhone,
          siteKey,
          track: (channel: OutboundChannel, ref: string) =>
            window.dispatchEvent(
              new CustomEvent('hsr:pricing-contact', { detail: { stationId: context.id, channel, ref } }),
            ),
        },
      });
    }
    window.addEventListener('hsr:open-contact', open);
    return () => window.removeEventListener('hsr:open-contact', open);
  }, [desk, deskPhone, hi, siteKey, stations, refCode]);
  return active ? <ContactDialog {...active} onClose={() => setActive(null)} /> : null;
}
