import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { analytics } from './index';
// Re-evaluate current visible content on consent, but never replay earlier interactions.
export function useAnalyticsView(name, items, list) {
  const { pathname } = useLocation();
  const signature = JSON.stringify({ items: items.filter(Boolean), item_list_id: list });
  useEffect(() => {
    const report = () => analytics.event(name, JSON.parse(signature), true);
    report();
    window.addEventListener('evolexx-consent', report);
    return () => window.removeEventListener('evolexx-consent', report);
  }, [name, signature, pathname]);
}
