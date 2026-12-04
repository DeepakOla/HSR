import React, { useEffect, useMemo, useState } from 'react';
import type { PublicStationItem } from '../../lib/stations-public';

interface Props {
  station: PublicStationItem;
  locale: 'en' | 'hi';
  initialVehicleClass?: 'CAR' | 'TRUCK_BUS';
  initialCylinders?: number;
  onClose: () => void;
}

interface Slot {
  slotCode: string;
  slotStartTime: string;
  slotEndTime: string;
  vehicleClass: string;
  isAvailable: boolean;
  remainingVehicles: number;
  remainingCylinders: number;
}

function clampWebCylinders(value: number, vehicleClass: 'CAR' | 'TRUCK_BUS'): number {
  const min = vehicleClass === 'TRUCK_BUS' ? 4 : 1;
  if (!Number.isFinite(value)) return min;
  return Math.min(6, Math.max(min, Math.round(value)));
}

export default function BookingBottomSheet({
  station,
  locale,
  initialVehicleClass,
  initialCylinders,
  onClose,
}: Props) {
  const hi = locale === 'hi';
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [vehicleClass, setVehicleClass] = useState<'CAR' | 'TRUCK_BUS'>(initialVehicleClass || 'CAR');
  const [cylinders, setCylinders] = useState(() =>
    clampWebCylinders(initialCylinders ?? (initialVehicleClass === 'TRUCK_BUS' ? 4 : 1), initialVehicleClass || 'CAR')
  );
  const [vehicleRegistration, setVehicleRegistration] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [slotCode, setSlotCode] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<any>(null);

  useEffect(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('hsr_booking_draft') || '{}');
      const nextClass: 'CAR' | 'TRUCK_BUS' =
        draft.vehicleClass === 'TRUCK_BUS' || draft.vehicleClass === 'CAR' ? draft.vehicleClass : initialVehicleClass || 'CAR';
      if (draft.vehicleRegistration) setVehicleRegistration(String(draft.vehicleRegistration));
      if (draft.ownerName) setOwnerName(String(draft.ownerName));
      if (draft.mobile) setMobile(String(draft.mobile));
      if (draft.vehicleClass === 'TRUCK_BUS' || draft.vehicleClass === 'CAR') setVehicleClass(nextClass);
      if (Number.isFinite(Number(draft.cylinders))) setCylinders(clampWebCylinders(Number(draft.cylinders), nextClass));
    } catch {
      // Session storage is optional; booking remains usable without it.
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        'hsr_booking_draft',
        JSON.stringify({
          stationId: station.id,
          vehicleClass,
          cylinders,
          vehicleRegistration,
          ownerName,
          mobile,
        })
      );
    } catch {
      // Session storage is optional; booking remains usable without it.
    }
  }, [station.id, vehicleClass, cylinders, vehicleRegistration, ownerName, mobile]);

  useEffect(() => {
    if (!date) return;
    setLoadingSlots(true);
    setSlotCode('');
    fetch(`/api/booking/reserve-slot/?stationId=${encodeURIComponent(station.id)}&date=${encodeURIComponent(date)}`)
      .then(async (res) => ({ ok: res.ok, payload: await res.json() }))
      .then(({ ok, payload }: { ok: boolean; payload: any }) => {
        const data = payload?.data;
        if (!ok || payload?.success === false || !data?.station) {
          throw new Error(payload?.error?.message || 'Could not load slots');
        }
        setSlots(Array.isArray(data.slots) ? data.slots : []);
      })
      .catch((err) => {
        setSlots([]);
        setError(err instanceof Error ? err.message : 'Could not load slots');
      })
      .finally(() => setLoadingSlots(false));
  }, [date, station.id]);

  const stationTariff = vehicleClass === 'TRUCK_BUS'
    ? Number(station.truckTariffPerCylInr ?? station.carTariffInr ?? 0)
    : Number(station.carTariffInr ?? 0);
  const slotPassFee = vehicleClass === 'TRUCK_BUS'
    ? Number(station.truckPlatformFeeInr ?? 0)
    : Number(station.carPlatformFeeInr ?? 0);

  const availableSlots = useMemo(
    () => slots.filter((slot) => slot.isAvailable),
    [slots]
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const boundedCylinders = clampWebCylinders(cylinders, vehicleClass);
      const response = await fetch('/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: station.id,
          slotDate: date,
          slotCode,
          vehicleRegistration,
          vehicleClass,
          bookedCylinderCount: boundedCylinders,
          customerName: ownerName,
          ownerLegalName: ownerName,
          customerMobile: mobile,
          bookingSource: 'DIRECT_WEB',
          acceptedDisclosures: true,
          emptyTankConfirmed: true,
        }),
      });
      const payload: any = await response.json();
      const bookingData = payload?.data;
      if (!response.ok || payload?.success === false || !bookingData?.bookingId) {
        throw new Error(payload?.error?.message || 'Booking could not be created');
      }
      setConfirmation(bookingData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking could not be created');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="hsr-booking-sheet-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="hsr-booking-sheet" role="dialog" aria-modal="true" aria-label={hi ? 'स्लॉट बुक करें' : 'Book a testing slot'}>
        <button type="button" className="hsr-booking-sheet-close" onClick={onClose} aria-label={hi ? 'बंद करें' : 'Close'}>×</button>
        {confirmation ? (
          <div className="hsr-booking-confirmation">
            <h3>{hi ? 'Gate Pass पुष्ट' : 'Gate Pass Confirmed'}</h3>
            <p><strong>{confirmation.bookingId}</strong></p>
            <p>{confirmation.stationName} · {confirmation.slotTimeWindow}</p>
            <p>{hi ? 'वाहन:' : 'Vehicle:'} {confirmation.vehicleRegistration}</p>
            <a
              className="hsr-btn-primary"
              target="_blank"
              rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent(
                `HSR ${hi ? 'Gate Pass' : 'Gate Pass'} ${confirmation.bookingId}: ${confirmation.stationName}, ${confirmation.slotDate}, ${confirmation.slotTimeWindow}`
              )}`}
            >
              {hi ? 'WhatsApp पर साझा करें' : 'Share on WhatsApp'}
            </a>
          </div>
        ) : (
          <form onSubmit={submit}>
            <h3>{hi ? 'स्लॉट बुक करें' : 'Book a Testing Slot'}</h3>
            <p className="hsr-booking-station">{station.name}</p>
            <div className="hsr-booking-fields">
              <label>{hi ? 'तारीख' : 'Date'}
                <input type="date" required value={date} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label>{hi ? 'वाहन श्रेणी' : 'Vehicle class'}
                <select value={vehicleClass} onChange={(e) => {
                  const next = e.target.value as 'CAR' | 'TRUCK_BUS';
                  setVehicleClass(next);
                  setCylinders(next === 'TRUCK_BUS' ? 4 : 1);
                }}>
                  <option value="CAR">{hi ? 'कार / ऑटो' : 'Car / Auto'}</option>
                  <option value="TRUCK_BUS">{hi ? 'ट्रक / बस' : 'Truck / Bus'}</option>
                </select>
              </label>
              <label>{hi ? 'सिलेंडर' : 'Cylinders'}
                <input
                  type="number"
                  min={vehicleClass === 'TRUCK_BUS' ? 4 : 1}
                  max={6}
                  value={cylinders}
                  onChange={(e) => setCylinders(clampWebCylinders(Number(e.target.value), vehicleClass))}
                />
              </label>
              <label>{hi ? 'वाहन नंबर' : 'Vehicle No.'}
                <input required value={vehicleRegistration} onChange={(e) => setVehicleRegistration(e.target.value.toUpperCase())} />
              </label>
              <label>{hi ? 'RC पर मालिक का नाम' : <>Owner Name (as on RC)</>}
                <input required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
              </label>
              <label>{hi ? 'मोबाइल' : 'Mobile'}
                <input required inputMode="tel" pattern="[0-9]{10}" value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} />
              </label>
              <label>{hi ? 'समय स्लॉट' : 'Time slot'}
                <select required value={slotCode} onChange={(e) => setSlotCode(e.target.value)} disabled={loadingSlots}>
                  <option value="">--</option>
                  {availableSlots.map((slot) => (
                    <option key={slot.slotCode} value={slot.slotCode}>
                      {slot.slotStartTime}–{slot.slotEndTime}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="hsr-booking-fees">
              <span>{hi ? 'गेट शुल्क' : 'Station Gate Tariff'} <strong>₹{stationTariff}/cyl</strong></span>
              <span>{hi ? 'स्लॉट पास' : 'Slot Pass'} <strong>₹{slotPassFee}</strong></span>
            </div>
            {error && <p className="hsr-assist-msg is-err" role="alert">{error}</p>}
            <button type="submit" className="hsr-btn-primary" disabled={submitting || !slotCode}>
              {submitting ? (hi ? 'बुक हो रहा है...' : 'Booking...') : (hi ? 'Gate Pass बुक करें' : 'Book Gate Pass')}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
