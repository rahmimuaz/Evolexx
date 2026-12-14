import React, { useEffect, useLayoutEffect, useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import {
  analytics,
  automaticTraffic,
  CONSENT_KEY,
  MARKETING_CONSENT_KEY,
  metaPixel,
} from './index';
import './AnalyticsConsent.css';

export default function AnalyticsConsent() {
  const gaActive = analytics.enabled();
  const metaActive = metaPixel.enabled();
  const active = gaActive || metaActive;
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);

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
        if (metaPixel.preference() !== 'granted') metaPixel.stop();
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

  if (!active) return null;

  const choose = (controller, value) => {
    const saved = controller.consent(value);
    setError(!saved);
    if (saved) {
      setOpen(false);
      window.dispatchEvent(new Event('evolexx-consent'));
    }
  };

  const gaPref = analytics.preference();
  const metaPref = metaPixel.preference();

  return <>
    {!open && <button className="analytics-settings" type="button" aria-expanded={false} onClick={() => setOpen(true)}>Cookie settings</button>}
    {open && <section className="analytics-consent" role="region" aria-label="Analytics cookie preferences">
      <h2>Cookie &amp; privacy preferences</h2>

      {gaActive && <div className="analytics-group">
        <div className="analytics-group-header">
          <h3>Analytics cookies (Google Analytics)</h3>
          <span className={`analytics-status ${gaPref === 'denied' ? 'off' : 'on'}`}>
            {gaPref === 'denied' ? 'Opted out' : 'On'}
          </span>
        </div>
        <p>EVOLEXX uses Google Analytics to understand visits and shopping activity unless you opt out here. {automaticTraffic.enabled() && 'Cookie-free visit counts are collected separately. '}Shopping works either way. You can opt out or re-enable Google Analytics at any time; opting out reloads this page to stop Google Analytics.</p>
        <div className="analytics-actions">
          <button type="button" onClick={() => choose(analytics, 'granted')}>Accept analytics</button>
          <button type="button" onClick={() => choose(analytics, 'denied')}>Opt out of analytics</button>
        </div>
      </div>}

      {metaActive && <div className="analytics-group">
        <div className="analytics-group-header">
          <h3>Marketing &amp; advertising (Meta Pixel)</h3>
          <span className={`analytics-status ${metaPref === 'granted' ? 'on' : 'off'}`}>
            {metaPref === 'granted' ? 'Enabled' : metaPref === 'denied' ? 'Declined' : 'Off by default'}
          </span>
        </div>
        <p>Optional Meta Pixel is off by default and only loads if you choose Accept marketing. It measures public store visits, product interest and completed orders for EVOLEXX advertising. Withdrawing reloads this page and removes Meta cookies.</p>
        <div className="analytics-actions">
          <button type="button" onClick={() => choose(metaPixel, 'granted')}>Accept marketing</button>
          <button type="button" onClick={() => choose(metaPixel, 'denied')}>
            {metaPref === 'granted' ? 'Withdraw marketing consent' : 'Decline marketing'}
          </button>
        </div>
      </div>}

      <div className="analytics-footer">
        <Link to="/privacy-policy">Privacy policy</Link>
        <button className="analytics-close" type="button" onClick={() => setOpen(false)}>Close</button>
      </div>
      {error && <p role="alert">Your browser could not save this choice. Revoking still stops tracking on this page. Please allow preference storage to remember your choice on future visits.</p>}
    </section>}
  </>;
}
