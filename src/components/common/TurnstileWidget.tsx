import React, { useEffect, useRef } from 'react';
import {
  mountTurnstileWidget,
  resolvePublicTurnstileSiteKey,
  type MountedTurnstileHandle,
} from '../../lib/turnstile-client';

interface TurnstileWidgetProps {
  siteKey?: string | null;
  action: string;
  onTokenChange: (token: string | null) => void;
  onActiveChange?: (active: boolean) => void;
  resetSignal?: number;
}

export default function TurnstileWidget({
  siteKey,
  action,
  onTokenChange,
  onActiveChange,
  resetSignal = 0,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<MountedTurnstileHandle | null>(null);
  const tokenCallbackRef = useRef(onTokenChange);
  const activeCallbackRef = useRef(onActiveChange);

  tokenCallbackRef.current = onTokenChange;
  activeCallbackRef.current = onActiveChange;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const resolvedKey = await resolvePublicTurnstileSiteKey(siteKey);
      if (cancelled) return;
      if (!resolvedKey) {
        activeCallbackRef.current?.(false);
        return;
      }
      activeCallbackRef.current?.(true);
      const handle = await mountTurnstileWidget(containerRef.current, {
        siteKey: resolvedKey,
        action,
        onTokenChange: (t) => {
          if (!cancelled) tokenCallbackRef.current(t);
        },
      });
      if (cancelled) {
        handle.destroy();
        return;
      }
      handleRef.current = handle;
    })();

    return () => {
      cancelled = true;
      handleRef.current?.destroy();
      handleRef.current = null;
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (resetSignal > 0) {
      handleRef.current?.reset();
    }
  }, [resetSignal]);

  return <div ref={containerRef} className="hsr-turnstile-container" />;
}
