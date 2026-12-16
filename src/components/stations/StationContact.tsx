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
  siteKey?: string | null;
  track?: (channel: 'CALL' | 'WHATSAPP', ref: string) => void;
};
type NumberPair = { phone: string; whatsapp: string };
export function StationContact({
  id,
  name,
  listed,
  vehicle,
  count,
  desk,
  hi,
  refCode,
  siteKey,
  track,
}: Props) {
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
    if (busy) return;
    if (save && (!validLeadMobile(mobile) || !person.trim())) {
      setError(hi ? 'सही नाम और मोबाइल नंबर दर्ज करें।' : 'Enter your name and a valid Indian mobile number.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/public/station-contact/?id=' + encodeURIComponent(id));
      if (!res.ok) throw new Error();
      const contact = (await res.json()) as NumberPair;
      if (save) {
        const result = await fetch('/api/public/station-demand/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contactRequest: true,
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
  if (listed && !numbers)
    return (
      <form
        className="lead-strip"
        onSubmit={(e) => {
          e.preventDefault();
          void reveal(true);
        }}
      >
        <strong>
          {hi ? 'संपर्क' : 'Contact'} · {label} · {count}{' '}
          {hi ? 'सिलेंडर' : count === 1 ? 'cylinder' : 'cylinders'}
        </strong>
        <label>
          {hi ? 'मोबाइल नंबर' : 'Mobile number'}
          <input
            type="tel"
            autoComplete="tel"
            required
            maxLength={16}
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
          />
        </label>
        <label>
          {hi ? 'नाम' : 'Name'}
          <input
            autoComplete="name"
            required
            maxLength={80}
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
            {hi ? 'सहेजें और नंबर देखें' : 'Save & show number'}
          </button>
          <button type="button" disabled={busy} onClick={() => void reveal(false)}>
            {hi ? 'बिना भरे नंबर देखें' : 'Skip & show number'}
          </button>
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
      {numbers?.phone && (
        <a href={'tel:' + numbers.phone} onClick={() => outbound('CALL')}>
          {hi ? 'कॉल' : 'Call'} {numbers.phone}
        </a>
      )}
      {listed && !numbers?.phone && (
        <span>{hi ? 'केंद्र का नंबर उपलब्ध नहीं है' : 'Station number unavailable'}</span>
      )}
      <a
        target="_blank"
        rel="noreferrer"
        onClick={() => outbound('WHATSAPP')}
        href={'https://wa.me/' + (numbers?.whatsapp || desk) + '?text=' + encodeURIComponent(message)}
      >
        {numbers?.whatsapp ? 'WhatsApp' : hi ? 'WhatsApp HSR सहायता' : 'WhatsApp HSR Desk'}
      </a>
    </div>
  );
}

export function PricingContact({ desk, hi, siteKey }: Pick<Props, 'desk' | 'hi' | 'siteKey'>) {
  const [context, setContext] = useState<Props | null>(null);
  useEffect(() => {
    function sync() {
      const panel = document.getElementById('pricing-contact-backdrop');
      const data = panel?.dataset;
      if (!panel || panel.hidden || !data?.station) {
        setContext(null);
        return;
      }
      setContext({
        id: data.station,
        name: data.name!,
        listed: data.listed === 'true',
        vehicle: data.vehicle!,
        count: Number(data.count),
        refCode: data.ref!,
        desk,
        hi,
        siteKey,
      });
    }
    sync();
    window.addEventListener('hsr:overlay-change', sync);
    return () => window.removeEventListener('hsr:overlay-change', sync);
  }, [desk, hi, siteKey]);
  return context ? (
    <StationContact
      key={context.id}
      {...context}
      track={(channel, ref) =>
        window.dispatchEvent(new CustomEvent('hsr:pricing-contact', { detail: { channel, ref } }))
      }
    />
  ) : null;
}
