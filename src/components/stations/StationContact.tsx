import MobileField from '../common/MobileField';
import { directionsHref, pricingSelection, stationDetailsHref, type ContactStation } from '../../lib/contact-links';
import { createPortal } from 'react-dom';
import { CylinderPicker } from '../booking/CylinderPicker';
import { exactCount, onlineCount } from '../../lib/booking-policy';
import React, { useState, useEffect } from 'react';
import { buildStationWhatsAppEnquiryMessage, validLeadMobile } from '../../lib/crm-refs';
import { todayInIndia } from '../../lib/expiry';
import TurnstileWidget from '../common/TurnstileWidget';
import './StationContact.css';

type Props = {
  id: string;
  name: string;
  listed: boolean;
  vehicle: string;
  count: number;
  desk: string;
  hi: boolean;
  refCode: string;
  rates?: Record<string, number | null>;
  directions?: string | null;
  siteKey?: string | null;
  track?: (channel: 'CALL' | 'WHATSAPP' | 'DIRECTIONS', ref: string) => void;
};
type NumberPair = { phone: string; whatsapp: string };
function LeadForm({ id, name, listed, vehicle, count, desk, hi, refCode, siteKey, track }: Props) {
  const requestKey = React.useRef('');
  const [mobile, setMobile] = useState('');
  const [person, setPerson] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [challenge, setChallenge] = useState(false);
  const [reset, setReset] = useState(0);
  const [saved, setSaved] = useState('');
  const [numbers, setNumbers] = useState<NumberPair | null>(null);
  const consent = hi
    ? 'HSR उपलब्धता के लिए कॉल या WhatsApp कर सकता है। सहमति वापस लें: contact@hsrcng.app'
    : 'HSR may call or WhatsApp me about availability. Withdraw at contact@hsrcng.app';
  const label =
    vehicle === 'BUS'
      ? hi
        ? 'बस'
        : 'Bus'
      : vehicle === 'TRUCK'
        ? hi
          ? 'ट्रक'
          : 'Truck'
        : hi
          ? 'कार'
          : 'Car';
  async function reveal(save: boolean) {
    if (busy || !exactCount(count)) return;
    if (save && (!validLeadMobile(mobile) || !person.trim())) {
      setError(hi ? 'सही नाम और मोबाइल नंबर दर्ज करें।' : 'Enter your name and a valid Indian mobile number.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      let contact: NumberPair = { phone: '', whatsapp: '' };
      if (listed) {
        const res = await fetch('/api/public/station-contact/?id=' + encodeURIComponent(id));
        if (!res.ok) throw new Error();
        contact = (await res.json()) as NumberPair;
      }
      if (save) {
        requestKey.current ||= crypto.randomUUID();
        const result = await fetch('/api/public/station-demand/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contactRequest: true,
            requestKey: requestKey.current,
            stationId: id,
            areaTown: name,
            vehicleType: vehicle,
            cylinderCount: count,
            customerName: person.trim(),
            preferredDate: date || undefined,
            whatsappMobile: mobile,
            source: 'WEB_CALLBACK',
            sourcePath: location.pathname,
            locale: hi ? 'hi' : 'en',
            consentGiven: true,
            consentText: consent,
            turnstileToken: token,
          }),
        });
        if (!result.ok) throw new Error();
        const body = (await result.json()) as { data?: { refCode?: string } };
        setSaved(body.data?.refCode || refCode);
      }
      setNumbers(contact);
    } catch {
      setError(hi ? 'अनुरोध पूरा नहीं हुआ। फिर प्रयास करें।' : 'Could not complete your request. Please retry.');
      setReset((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }
  if (!numbers)
    return (
      <form
        className="lead-strip"
        onSubmit={(e) => {
          e.preventDefault();
          void reveal(true);
        }}
      >
        <strong>
          {hi ? 'वैकल्पिक कॉलबैक' : 'Optional callback'} · {label} · {count}{' '}
          {hi ? 'सिलेंडर' : count === 1 ? 'cylinder' : 'cylinders'}
        </strong>
        <label>
          {hi ? 'मोबाइल नंबर' : 'Mobile number'}
          <MobileField hi={hi} value={mobile} onChange={setMobile} required />
        </label>
        <label>
          {hi ? 'नाम' : 'Name'}
          <input
            autoComplete="name"
            required
            maxLength={80}
            placeholder={hi?'जैसे रमेश कुमार':'e.g. Ramesh Kumar'}
            value={person}
            onChange={(e) => setPerson(e.target.value)}
          />
        </label>
        <label>
          {hi ? 'पसंदीदा तारीख (वैकल्पिक)' : 'Preferred date (optional)'}
          <input type="date" min={todayInIndia()} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="lead-consent">
          <input type="checkbox" required />
          {consent}
        </label>
        <TurnstileWidget
          siteKey={siteKey}
          action="station_demand"
          onTokenChange={setToken}
          onActiveChange={setChallenge}
          resetSignal={reset}
        />
        {error && <span role="alert">{error}</span>}
        <div className="contact-links">
          <button disabled={busy || (challenge && !token)} type="submit">
            {!listed ? (hi ? 'कॉलबैक माँगें' : 'Request callback') : hi ? 'सहेजें और नंबर देखें' : 'Save & show number'}
          </button>
          {listed && (
            <button type="button" disabled={busy} onClick={() => void reveal(false)}>
              {hi ? 'बिना भरे नंबर देखें' : 'Skip & show number'}
            </button>
          )}
        </div>
      </form>
    );
  const ref = saved || refCode;
  function outbound(channel: 'CALL' | 'WHATSAPP') {
    if (track) return track(channel, ref);
    const payload = JSON.stringify({
      stationId: id,
      refCode: ref,
      channel,
      vehicleFilter: vehicle,
      pagePath: location.pathname,
    });
    if (
      !navigator.sendBeacon?.(
        '/api/public/track-outbound/',
        new Blob([payload], { type: 'application/json' }),
      )
    ) {
      void fetch('/api/public/track-outbound/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }
  }
  const message = buildStationWhatsAppEnquiryMessage({
    stationName: name,
    vehicleLabel: vehicle,
    cylinderCount: count,
    customerName: saved ? person.trim() : undefined,
    preferredDate: saved ? date : undefined,
    hindi: hi,
    refCode: ref,
  });
  return (
    <div className="contact-links">
      {saved && (
        <span role="status">
          {hi ? 'अनुरोध दर्ज हुआ' : 'Callback requested'} · {saved}
        </span>
      )}
      {numbers?.phone && (
        <a href={'tel:' + numbers.phone} onClick={() => outbound('CALL')}>
          {hi ? 'कॉल' : 'Call'} {numbers.phone}
        </a>
      )}
      {listed && !numbers?.phone && (
        <span>{hi ? 'केंद्र का नंबर उपलब्ध नहीं है' : 'Station number unavailable'}</span>
      )}
      {(numbers?.whatsapp || saved) && (
        <a
          target="_blank"
          rel="noreferrer"
          onClick={() => outbound('WHATSAPP')}
          href={'https://wa.me/' + (numbers?.whatsapp || desk) + '?text=' + encodeURIComponent(message)}
        >
          {numbers?.whatsapp ? 'WhatsApp' : hi ? 'WhatsApp HSR सहायता' : 'WhatsApp HSR Desk'}
        </a>
      )}
    </div>
  );
}

function DeskLink({ id, name, count, vehicle, desk, hi, refCode, track }: Props) {
  if (!exactCount(count)) return null;
  const message = buildStationWhatsAppEnquiryMessage({
    stationName: name,
    vehicleLabel: vehicle,
    cylinderCount: count,
    hindi: hi,
    refCode,
  });
  return (
    <a
      className="desk-wa"
      href={'https://wa.me/' + desk + '?text=' + encodeURIComponent(message)}
      target="_blank"
      rel="noreferrer"
      onClick={() => {
        if (track) track('WHATSAPP', refCode);
        else
          navigator.sendBeacon?.(
            '/api/public/track-outbound/',
            new Blob(
              [
                JSON.stringify({
                  stationId: id,
                  refCode,
                  channel: 'WHATSAPP',
                  vehicleFilter: vehicle,
                  pagePath: location.pathname,
                }),
              ],
              { type: 'application/json' },
            ),
          );
      }}
    >
      {hi ? 'WhatsApp HSR सहायता' : 'WhatsApp HSR Desk'}
    </a>
  );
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
  const [vehicle, setVehicle] = useState(context.vehicle);
  const [count, setCount] = useState(context.count);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const { hi, name, id, rates, listed } = context;
  const rate = rates?.[vehicle];
  const details = stationDetailsHref(id, vehicle, count, hi);
  const directions = directionsHref(context.directions);
  const props = { ...context, vehicle, count };
  React.useLayoutEffect(() => {
    const node = dialog.current!;
    const sheet = trigger?.closest<HTMLDialogElement>('dialog.station-sheet,dialog.checkout-dialog');
    const scroll = sheet?.querySelector('.pane-body');
    const top = scroll?.scrollTop || 0;
    sheet?.close();
    node.showModal();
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
          detail: { open: !!document.querySelector('.station-sheet[open],.checkout-dialog[open],.station-pane') },
        }),
      );
    };
  }, [trigger]);
  return createPortal(
    <dialog
      id="pricing-contact-dialog"
      className="contact-dialog"
      aria-labelledby="pc-title"
      ref={dialog}
      onCancel={(e) => {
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
      <header>
        <h2 id="pc-title">{name}</h2>
        <button id="pc-close" type="button" onClick={onClose} aria-label={hi ? 'बंद करें' : 'Close'}>
          ×
        </button>
      </header>
      <div className="contact-context">
        <label>
          {hi ? 'वाहन' : 'Vehicle'}
          <select value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
            {['CAR', 'TRUCK', 'BUS'].map((v, i) => (
              <option key={v} value={v}>
                {(hi ? ['कार', 'ट्रक', 'बस'] : ['Car', 'Truck', 'Bus'])[i]}
              </option>
            ))}
          </select>
        </label>
        <CylinderPicker value={count} onChange={setCount} hi={hi} />
      </div>
      <p role="status">
        {!exactCount(count)
          ? hi
            ? 'सही संख्या चुनें'
            : 'Choose the exact quantity'
          : rate != null
            ? '₹' +
              (rate * count).toLocaleString('en-IN') +
              (hi ? ' स्टेशन शुल्क · GST सहित' : ' station total incl. GST')
            : hi
              ? 'शुल्क पूछें'
              : 'Ask for station rate'}
      </p>
      {!onlineCount(count) && (
        <p>
          {hi
            ? 'एक वाहन · HSR सहायता। 12 से अधिक के लिए डेस्क से संपर्क करें।'
            : 'Single vehicle assistance. For more than 12, contact the desk.'}
        </p>
      )}
      <DeskLink {...props} />
      <p>{hi ? 'पूछताछ से स्लॉट बुक नहीं होता।' : 'An enquiry does not reserve a slot.'}</p>
      {exactCount(count) && (listed || !onlineCount(count)) && <LeadForm key={vehicle + count} {...props} />}
      <div className="contact-links">
        {directions && (
          <a
            href={directions}
            target="_blank"
            rel="noreferrer"
            onClick={() => context.track?.('DIRECTIONS', context.refCode)}
          >
            {hi ? 'रास्ता देखें' : 'Get Directions'}
          </a>
        )}
        {details && (
          <a href={details}>
            {hi ? 'केंद्र विवरण' : 'Station details'}
          </a>
        )}
        <a href={'mailto:contact@hsrcng.app?subject=' + encodeURIComponent(name)}>
          {hi ? 'सुधार बताएँ' : 'Report incorrect info'}
        </a>
      </div>
    </dialog>,
    document.body,
  );
}

export function StationContact(props: Props & { row?: boolean }) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const { hi, listed, count } = props;
  return (
    <div className="contact-links">
      {!props.row && <DeskLink {...props} />}
      {(props.row || listed || !onlineCount(count)) && (
        <button type="button" aria-haspopup="dialog" onClick={(e) => setTrigger(e.currentTarget)}>
          {props.row ? (hi ? 'संपर्क' : 'Contact') : listed ? (hi ? 'स्टेशन को कॉल करें' : 'Call Station') : hi ? 'HSR सहायता' : 'Ask HSR Desk'}
        </button>
      )}
      {trigger && <ContactDialog context={props} onClose={() => setTrigger(null)} trigger={trigger} />}
    </div>
  );
}

type PricingProps = Pick<Props, 'desk' | 'hi' | 'siteKey' | 'refCode'> & { stations: ContactStation[] };
type ContactEvent = { trigger: unknown; vehicle: unknown; count: unknown };

export function PricingContact({ desk, hi, siteKey, stations, refCode }: PricingProps) {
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
          refCode,
          hi,
          desk,
          siteKey,
          track: (channel: string, ref: string) =>
            window.dispatchEvent(new CustomEvent('hsr:pricing-contact', { detail: { stationId: context.id, channel, ref } })),
        },
      });
    }
    window.addEventListener('hsr:open-contact', open);
    return () => window.removeEventListener('hsr:open-contact', open);
  }, [desk, hi, siteKey, stations, refCode]);
  return active ? <ContactDialog {...active} onClose={() => setActive(null)} /> : null;
}
