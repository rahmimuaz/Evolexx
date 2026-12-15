import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import {
  analytics,
  automaticTraffic,
  CONSENT_KEY,
  MARKETING_CONSENT_KEY,
  metaPixel,
} from './index';
import './AnalyticsConsent.css';

function CookieIcon() {
  return (
    <svg
      className="analytics-cookie-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5" />
      <circle cx="8.5" cy="9.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="14" r="1" fill="currentColor" stroke="none" />
      <circle cx="9.5" cy="15.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="13" cy="18" r="0.85" fill="currentColor" stroke="none" />
    </svg>
  );
}

export default function AnalyticsConsent() {
  const gaActive = analytics.enabled();
  const metaActive = metaPixel.enabled();
  const active = gaActive || metaActive;
  const metaOptOut = metaPixel.consentMode() === 'opt-out';
  const metaCapiDisclosed = process.env.REACT_APP_META_CAPI_ENABLED === 'true';
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [draftGa, setDraftGa] = useState(() => analytics.preference() !== 'denied');
  const [draftMeta, setDraftMeta] = useState(() => metaPixel.consented());
  const [initialDraftGa, setInitialDraftGa] = useState(() => analytics.preference() !== 'denied');
  const [initialDraftMeta, setInitialDraftMeta] = useState(() => metaPixel.consented());
  const [metaTouched, setMetaTouched] = useState(false);
  const triggerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const wasOpenRef = useRef(false);

  useEffect(() => { automaticTraffic.start(); }, []);
  useLayoutEffect(() => { if (active) analytics.page(); }, [active, pathname]);

  useEffect(() => {
    if (!active) return undefined;
    const storage = e => {
      if ((e.key === CONSENT_KEY || e.key === null) && gaActive) {
        if (analytics.preference() === 'denied') analytics.stop();
        else { analytics.page(); window.dispatchEvent(new Event('evolexx-consent')); }
      }
      if ((e.key === MARKETING_CONSENT_KEY || e.key === null) && metaActive) {
        if (!metaPixel.consented()) metaPixel.stop();
        else { metaPixel.page(); window.dispatchEvent(new Event('evolexx-consent')); }
      }
      setOpen(false);
    };
    const click = e => {
      const link = e.target.closest?.('a[href]');
      if (!link) return;
      try {
        const url = new URL(link.href);
        if (['wa.me', 'api.whatsapp.com', 'web.whatsapp.com'].includes(url.hostname)) analytics.event('whatsapp_click');
        else if (url.protocol === 'tel:') analytics.event('contact_click', { method: 'phone' });
        else if (url.protocol === 'mailto:') analytics.event('contact_click', { method: 'email' });
        else if (url.origin === window.location.origin && url.pathname === '/contact') analytics.event('contact_click', { method: 'contact_page' });
      } catch { /* Analytics must never interfere with a link. */ }
    };
    window.addEventListener('storage', storage);
    document.addEventListener('click', click);
    return () => {
      window.removeEventListener('storage', storage);
      document.removeEventListener('click', click);
    };
  }, [active, gaActive, metaActive]);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      closeButtonRef.current?.focus();
      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setOpen(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus();
    }
    return undefined;
  }, [open]);

  if (!active) return null;

  const openModal = () => {
    const gaCurrent = analytics.preference() !== 'denied';
    const metaCurrent = metaPixel.consented();
    setDraftGa(gaCurrent);
    setInitialDraftGa(gaCurrent);
    setDraftMeta(metaCurrent);
    setInitialDraftMeta(metaCurrent);
    setMetaTouched(false);
    setError(false);
    setOpen(true);
  };

  const closeModal = () => {
    setError(false);
    setOpen(false);
  };

  const savePreferences = () => {
    const gaTarget = draftGa ? 'granted' : 'denied';
    const metaTarget = draftMeta ? 'granted' : 'denied';
    const gaChanged = draftGa !== initialDraftGa;
    const metaChanged = metaTouched && draftMeta !== initialDraftMeta;
    const gaStopping = gaActive && gaChanged && gaTarget === 'denied';
    let saved = true;

    if (metaActive && metaChanged) {
      try {
        window.fetch?.('/api/users/marketing-preference', {
          method: 'PUT',
          credentials: 'include',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: metaTarget }),
        })?.catch?.(() => {});
      } catch { /* Server preference sync is best-effort and must not block local withdrawal. */ }
    }

    if (gaActive && gaChanged && gaTarget === 'granted') {
      saved = analytics.consent('granted') && saved;
    }
    if (metaActive && metaChanged && metaTarget === 'granted') {
      saved = metaPixel.consent('granted', { reload: !gaStopping }) && saved;
    }
    if (metaActive && metaChanged && metaTarget === 'denied') {
      saved = metaPixel.consent('denied', { reload: !gaStopping }) && saved;
    }
    if (gaActive && gaChanged && gaTarget === 'denied') {
      saved = analytics.consent('denied') && saved;
    }

    setError(!saved);
    if (saved) {
      setOpen(false);
      window.dispatchEvent(new Event('evolexx-consent'));
    }
  };

  return (
    <>
      {!open && (
        <button
          ref={triggerRef}
          className="analytics-settings"
          type="button"
          aria-expanded={false}
          aria-haspopup="dialog"
          data-testid="cookie-settings-trigger"
          onClick={openModal}
        >
          <CookieIcon />
          <span>Cookie settings</span>
        </button>
      )}
      {open && (
        <div
          className="analytics-backdrop"
          onClick={(e) => { if (e.target === e.currentTarget) closeModal(); }}
        >
          <section
            className="analytics-consent"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cookie-preferences-title"
            data-testid="cookie-preferences-modal"
          >
            <div className="analytics-modal-header">
              <div className="analytics-title-wrap">
                <span className="analytics-badge" aria-hidden="true">
                  <CookieIcon />
                </span>
                <div>
                  <h2 id="cookie-preferences-title">Cookie &amp; privacy preferences</h2>
                  <p className="analytics-subtitle">Choose how EVOLEXX uses analytics and optional marketing cookies.</p>
                </div>
              </div>
              <button
                ref={closeButtonRef}
                className="analytics-icon-close"
                type="button"
                aria-label="Close cookie preferences"
                onClick={closeModal}
              >
                &times;
              </button>
            </div>

            {gaActive && (
              <div className="analytics-group">
                <div className="analytics-group-header">
                  <div className="analytics-group-title">
                    <h3 id="analytics-group-heading">Analytics cookies (Google Analytics)</h3>
                    <span className={`analytics-status ${draftGa ? 'on' : 'off'}`}>
                      {draftGa ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draftGa}
                    aria-labelledby="analytics-group-heading"
                    data-testid="analytics-toggle"
                    className={`analytics-switch ${draftGa ? 'on' : 'off'}`}
                    onClick={() => setDraftGa(prev => !prev)}
                  >
                    <span className="analytics-switch-thumb" aria-hidden="true" />
                  </button>
                </div>
                <p>
                  EVOLEXX uses Google Analytics to understand visits and shopping activity unless switched off here.{' '}
                  {automaticTraffic.enabled() && 'Cookie-free visit counts are collected separately. '}
                  Shopping works either way; turning this off reloads the page and removes analytics cookies.
                </p>
              </div>
            )}

            {metaActive && (
              <div className="analytics-group">
                <div className="analytics-group-header">
                  <div className="analytics-group-title">
                    <h3 id="marketing-group-heading">
                      {metaCapiDisclosed
                        ? 'Marketing & advertising (Meta Pixel & Conversions API)'
                        : 'Marketing & advertising (Meta Pixel)'}
                    </h3>
                    <span className={`analytics-status ${draftMeta ? 'on' : 'off'}`}>
                      {draftMeta ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draftMeta}
                    aria-labelledby="marketing-group-heading"
                    data-testid="marketing-toggle"
                    className={`analytics-switch ${draftMeta ? 'on' : 'off'}`}
                    onClick={() => {
                      setDraftMeta(prev => !prev);
                      setMetaTouched(true);
                    }}
                  >
                    <span className="analytics-switch-thumb" aria-hidden="true" />
                  </button>
                </div>
                <p>
                  {metaCapiDisclosed
                    ? metaOptOut
                      ? 'Meta Pixel measures browser-side visits, product interest and completed orders without automatic form collection, and Meta Conversions API sends server-side Purchase events for placed orders using minimized hashed customer matching information (SHA-256 hashed email and account ID), sanitized Meta browser identifiers, verified IP address and user agent unless switched off here. Turning this off stops browser and future server-side Meta measurement on this browser (and syncs to your account when online), reloads this page and removes Meta cookies.'
                      : 'Optional Meta advertising measurement is off by default and activates only if you turn this on and save preferences. When enabled, Meta Pixel measures browser-side visits, product interest and completed orders without automatic form collection, and Meta Conversions API sends server-side Purchase events for placed orders using minimized hashed customer matching information (SHA-256 hashed email and account ID), sanitized Meta browser identifiers, verified IP address and user agent. Turning this off stops browser and future server-side Meta measurement on this browser (and syncs to your account when online), reloads this page and removes Meta cookies.'
                    : metaOptOut
                      ? 'Meta Pixel measures public store visits, product interest and completed orders for EVOLEXX advertising unless switched off here, without automatic form collection. Turning it off reloads this page and removes Meta cookies.'
                      : 'Optional Meta Pixel is off by default and only loads if you turn this on and save preferences. It measures public store visits, product interest and completed orders without automatic form collection. Turning it off reloads this page and removes Meta cookies.'}
                </p>
              </div>
            )}

            <div className="analytics-footer">
              <Link className="analytics-policy-link" to="/privacy-policy" onClick={() => setOpen(false)}>
                Privacy policy
              </Link>
              <div className="analytics-footer-actions">
                <button className="analytics-close" type="button" onClick={closeModal}>
                  Close
                </button>
                <button
                  className="analytics-save"
                  type="button"
                  data-testid="save-cookie-preferences"
                  onClick={savePreferences}
                >
                  Save preferences
                </button>
              </div>
            </div>
            {error && (
              <p className="analytics-error" role="alert">
                Your browser could not save this choice. Revoking still stops tracking on this page. Please allow preference storage to remember your choice on future visits.
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
