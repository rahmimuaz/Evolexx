import React, { useEffect, useLayoutEffect, useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { analytics, CONSENT_KEY } from './index';
import './AnalyticsConsent.css';

export default function AnalyticsConsent() {
  const active = analytics.enabled();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(() => active && !analytics.preference());
  const [error, setError] = useState(false);
  useLayoutEffect(() => { if (active) analytics.page(); }, [active, pathname]);
  useEffect(() => {
    if (!active) return undefined;
    const storage = e => {
      if (e.key !== CONSENT_KEY && e.key !== null) return;
      if (analytics.preference() !== 'granted') analytics.stop();
      else { analytics.page(); window.dispatchEvent(new Event('evolexx-consent')); }
      setOpen(!analytics.preference());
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
    return () => { window.removeEventListener('storage', storage); document.removeEventListener('click', click); };
  }, [active]);
  if (!active) return null;
  const choose = value => {
    const saved = analytics.consent(value);
    setError(!saved);
    if (saved) { setOpen(false); window.dispatchEvent(new Event('evolexx-consent')); }
  };
  return <>
    <button className="analytics-settings" type="button" onClick={() => setOpen(true)}>Cookie settings</button>
    {open && <section className="analytics-consent" role="region" aria-label="Analytics cookie preferences">
      <h2>Analytics cookies</h2>
      <p>With your permission, EVOLEXX uses Google Analytics to understand visits and shopping activity. Optional analytics is off until you accept. Shopping works either way. You can change your choice in Cookie settings. Withdrawing reloads this page to stop analytics.</p>
      <Link to="/privacy-policy">Privacy policy</Link>
      <div className="analytics-actions">
        <button type="button" onClick={() => choose('granted')}>Accept analytics</button>
        <button type="button" onClick={() => choose('denied')}>{analytics.preference() === 'granted' ? 'Withdraw analytics consent' : 'Reject optional cookies'}</button>
        {analytics.preference() && <button type="button" onClick={() => setOpen(false)}>Close</button>}
      </div>
      {error && <p role="alert">Your browser could not save this choice. Withdrawal still stops analytics on this page. Please allow preference storage to remember your choice on future visits.</p>}
    </section>}
  </>;
}
