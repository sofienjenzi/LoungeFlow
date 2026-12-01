import { useSyncExternalStore } from 'react';
import { getLang, subscribeLang } from './index';

export const useLang = () => useSyncExternalStore(subscribeLang, getLang, getLang);
