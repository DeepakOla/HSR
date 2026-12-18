import React, { useEffect, useRef } from 'react';
import InlineBooking from '../booking/InlineBooking';

type Props = React.ComponentProps<typeof InlineBooking> & { onClose: () => void };

export default function BookingBottomSheet({ onClose, ...props }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="checkout-dialog"
      aria-label={props.locale === 'hi' ? 'स्लॉट बुक करें' : 'Book a testing slot'}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }}
    >
      <button type="button" className="checkout-close" onClick={onClose} aria-label={props.locale==='hi'?'बंद करें':'Close'}>
        ×
      </button>
      <InlineBooking {...props} />
    </dialog>
  );
}
