import React, {useId, useState} from 'react';
import {normalizeIndianMobileDigits} from '../../lib/crm-refs';

export default function MobileField({hi,value,onChange,required=false}:{
  hi:boolean; value:string; onChange:(value:string)=>void; required?:boolean
}) {
  const id=useId();
  const [touched,setTouched]=useState(false);
  const invalid=touched && (required || !!value) && !/^[6-9]\d{9}$/.test(normalizeIndianMobileDigits(value));
  return <>
    <span style={{display:'flex',alignItems:'center',gap:8}}>
      <span>+91</span>
      <input type="tel" inputMode="tel" autoComplete="tel-national" required={required}
        style={{minWidth:0,flex:1,fontSize:16}} placeholder="98765 43210" value={value}
        aria-invalid={invalid} aria-describedby={id}
        onBlur={()=>{setTouched(true);const digits=normalizeIndianMobileDigits(value);if(digits)onChange(digits)}}
        onChange={e=>onChange(e.target.value)}/>
    </span>
    <small id={id} aria-live="polite">{invalid
      ? (hi?'6–9 से शुरू होने वाले 10 अंक डालें।':'Enter 10 digits starting with 6–9.')
      : (hi?'10 अंक डालें। +91 या 0 के साथ भी पेस्ट कर सकते हैं।':'Enter 10 digits. Pasting +91 or a leading 0 also works.')}</small>
  </>;
}
