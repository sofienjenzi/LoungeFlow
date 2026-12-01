import { create } from 'zustand';
import type { User } from '../types';
import { can, hasPrivilege } from '../lib/permissions';
import type { Privilege } from '../types';
import { useApp } from './store';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface ReasonReq {
  title: string;
  message?: string;
  options?: string[];
  placeholder?: string;
  resolve: (v: string | null) => void;
}

interface ApprovalReq {
  title: string;
  resolve: (u: User | null) => void;
}

interface ConfirmReq {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (v: boolean) => void;
}

interface UIState {
  toasts: Toast[];
  reason: ReasonReq | null;
  approval: ApprovalReq | null;
  confirm: ConfirmReq | null;
}

export const useUI = create<UIState>(() => ({ toasts: [], reason: null, approval: null, confirm: null }));

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'success') {
  const id = ++toastId;
  useUI.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }));
  setTimeout(() => useUI.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 5000 : 3000);
}

/** Demande un motif (annulation, remise, perte…) */
export function askReason(opts: Omit<ReasonReq, 'resolve'>) {
  return new Promise<string | null>((resolve) => {
    useUI.setState({
      reason: {
        ...opts,
        resolve: (v) => {
          useUI.setState({ reason: null });
          resolve(v);
        },
      },
    });
  });
}

export function askConfirm(opts: Omit<ConfirmReq, 'resolve'>) {
  return new Promise<boolean>((resolve) => {
    useUI.setState({
      confirm: {
        ...opts,
        resolve: (v) => {
          useUI.setState({ confirm: null });
          resolve(v);
        },
      },
    });
  });
}

/**
 * Autorisation gérant / admin pour les actions sensibles.
 * Si l'utilisateur connecté a déjà le droit "approve", il valide lui-même.
 */
export function askApproval(title: string) {
  const s = useApp.getState();
  const current = s.users.find((u) => u.id === s.currentUserId);
  if (current && can(current, 'approve')) return Promise.resolve<User | null>(current);
  return new Promise<User | null>((resolve) => {
    useUI.setState({
      approval: {
        title,
        resolve: (u) => {
          useUI.setState({ approval: null });
          resolve(u);
        },
      },
    });
  });
}

/**
 * Action soumise à un droit : le serveur qui a reçu ce droit agit seul,
 * sinon le code PIN d'un gérant / admin est demandé. Renvoie la personne qui autorise.
 */
export function authorize(p: Privilege, title: string) {
  const s = useApp.getState();
  const current = s.users.find((u) => u.id === s.currentUserId);
  if (current && hasPrivilege(current, p)) return Promise.resolve<User | null>(current);
  return askApproval(title);
}
