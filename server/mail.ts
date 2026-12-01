/**
 * Envoi des rapports X / Z par email.
 * La configuration (serveur d'envoi SMTP + adresses validées) reste sur le PC serveur : server-data/mail.json.
 * MAIL_DRY_RUN=1 : rien n'est envoyé, les emails sont écrits dans server-data/outbox/ (tests).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export interface MailConfig {
  smtp?: SmtpConfig;
  recipients: { email: string; verifiedAt: number }[];
  pending?: { email: string; code: string; expires: number; tries: number };
  sendX: boolean;
  sendZ: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE_TTL = 15 * 60000;

export function createMailer(dataDir: string) {
  const file = path.join(dataDir, 'mail.json');
  const outbox = path.join(dataDir, 'outbox');
  const dryRun = process.env.MAIL_DRY_RUN === '1';
  let cfg: MailConfig = { recipients: [], sendX: true, sendZ: true };
  try {
    if (fs.existsSync(file)) cfg = { ...cfg, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    /* fichier illisible : configuration vide */
  }
  const save = () => fs.writeFileSync(file, JSON.stringify(cfg, null, 2), { mode: 0o600 });

  async function send(to: string[], subject: string, text: string, html: string) {
    if (to.length === 0) throw new Error('Aucune adresse email validée');
    if (dryRun) {
      fs.mkdirSync(outbox, { recursive: true });
      const name = `${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      fs.writeFileSync(path.join(outbox, name), JSON.stringify({ to, subject, text, html }, null, 2));
      return;
    }
    if (!cfg.smtp) throw new Error('Envoi d’emails non configuré');
    const s = cfg.smtp;
    const transport = nodemailer.createTransport({ host: s.host, port: s.port, secure: s.secure, auth: s.user ? { user: s.user, pass: s.pass } : undefined });
    await transport.sendMail({ from: s.from || s.user, to: to.join(', '), subject, text, html });
  }

  return {
    get config() {
      return cfg;
    },
    verifiedEmails: () => cfg.recipients.map((r) => r.email),
    status: () => ({
      configured: !!cfg.smtp || dryRun,
      dryRun,
      smtp: cfg.smtp ? { host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.secure, user: cfg.smtp.user, from: cfg.smtp.from, hasPassword: !!cfg.smtp.pass } : null,
      recipients: cfg.recipients,
      pending: cfg.pending && cfg.pending.expires > Date.now() ? { email: cfg.pending.email, expires: cfg.pending.expires } : null,
      sendX: cfg.sendX,
      sendZ: cfg.sendZ,
    }),
    setConfig(input: { smtp?: Partial<SmtpConfig>; sendX?: boolean; sendZ?: boolean }) {
      if (input.smtp) {
        const p = input.smtp;
        const host = String(p.host ?? '').trim();
        if (!host) throw new Error('Serveur SMTP obligatoire');
        cfg.smtp = {
          host,
          port: Number(p.port) || 587,
          secure: !!p.secure,
          user: String(p.user ?? '').trim(),
          // Mot de passe vide = on garde l'ancien
          pass: p.pass ? String(p.pass) : (cfg.smtp?.pass ?? ''),
          from: String(p.from ?? '').trim(),
        };
      }
      if (input.sendX !== undefined) cfg.sendX = !!input.sendX;
      if (input.sendZ !== undefined) cfg.sendZ = !!input.sendZ;
      save();
    },
    /** Envoie un code à 6 chiffres à l'adresse choisie par l'admin */
    async requestVerification(emailRaw: string, establishment: string) {
      const email = String(emailRaw ?? '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new Error('Adresse email invalide');
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      cfg.pending = { email, code, expires: Date.now() + CODE_TTL, tries: 0 };
      save();
      await send(
        [email],
        `${establishment} – code de vérification`,
        `Votre code de vérification est : ${code}\n\nSaisissez-le dans l’application (Réglages › Rapports par email) pour recevoir les rapports X et Z de ${establishment}.\nCe code expire dans 15 minutes.`,
        `<p>Votre code de vérification est :</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>Saisissez-le dans l’application (Réglages › Rapports par email) pour recevoir les rapports X et Z de <b>${escapeHtml(establishment)}</b>.<br>Ce code expire dans 15 minutes.</p>`,
      );
      return email;
    },
    confirmVerification(emailRaw: string, codeRaw: string) {
      const email = String(emailRaw ?? '').trim().toLowerCase();
      const p = cfg.pending;
      if (!p || p.email !== email) throw new Error('Aucune vérification en cours pour cette adresse');
      if (p.expires < Date.now()) throw new Error('Code expiré, demandez-en un nouveau');
      if (p.tries >= 5) throw new Error('Trop d’essais, demandez un nouveau code');
      if (String(codeRaw ?? '').trim() !== p.code) {
        p.tries++;
        save();
        throw new Error('Code incorrect');
      }
      cfg.recipients = [...cfg.recipients.filter((r) => r.email !== email), { email, verifiedAt: Date.now() }];
      cfg.pending = undefined;
      save();
      return email;
    },
    removeRecipient(emailRaw: string) {
      const email = String(emailRaw ?? '').trim().toLowerCase();
      cfg.recipients = cfg.recipients.filter((r) => r.email !== email);
      save();
    },
    send,
  };
}

export type Mailer = ReturnType<typeof createMailer>;

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
