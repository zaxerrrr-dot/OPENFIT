// Poczta – tylko kod resetu hasła. Habcore Gym maili nie wysyła (reset = kod od administratora); tu reset mailem
// jest DODATKIEM, włączanym konfiguracją SMTP w /var/lib/openfit/.env (nigdy w repo):
//   SMTP_URL=smtps://uzytkownik:haslo@smtp.example.com:465   (albo smtp://…:587 – STARTTLS)
//   MAIL_FROM="OpenFIT <fit@example.com>"
//   FIT_PUBLIC_URL=https://fit.example.com/fit/     (link w mailu)
// Bez SMTP_URL: createMailer() → null, trasa „nie pamiętam hasła” odpowiada 503 i działa kod od administratora.
// Treść maila: tylko nazwa konta, kod i link – żadnych danych z dziennika.
import { APP_NAME } from './app.js';

const RESET = {
  pl: ({ name, code, minutes, url }) => ({
    subject: `${APP_NAME} – kod do ustawienia nowego hasła`,
    text: `Cześć ${name},\n\nktoś (miejmy nadzieję, że Ty) poprosił o nowe hasło do konta „${name}” w ${APP_NAME}.\n\n` +
      `Kod: ${code}\nWażny przez ${minutes} min.\n\n` +
      (url ? `Wpisz go na ekranie „Nie pamiętam hasła”: ${url}\n\n` : '') +
      'Jeśli to nie Ty – zignoruj tę wiadomość, Twoje obecne hasło dalej działa.\n'
  }),
  en: ({ name, code, minutes, url }) => ({
    subject: `${APP_NAME} – your password reset code`,
    text: `Hi ${name},\n\nsomeone (hopefully you) asked for a new password for the “${name}” account in ${APP_NAME}.\n\n` +
      `Code: ${code}\nValid for ${minutes} min.\n\n` +
      (url ? `Enter it on the “Forgot password” screen: ${url}\n\n` : '') +
      'If this wasn’t you, ignore this message – your current password still works.\n'
  })
};
/** Treść maila z kodem resetu w języku konta (pl domyślnie). */
export const resetMail = (lang, data) => (RESET[lang] || RESET.en)(data);

export async function createMailer(env = process.env, { log = () => {} } = {}) {
  if (!env.SMTP_URL) return null;
  const { default: nodemailer } = await import('nodemailer');
  const transport = nodemailer.createTransport(env.SMTP_URL);
  const from = env.MAIL_FROM || `${APP_NAME} <no-reply@localhost>`;
  const url = env.FIT_PUBLIC_URL || '';
  return {
    async sendReset({ to, name, code, minutes, lang = 'en' }) {
      await transport.sendMail({ from, to, ...resetMail(lang, { name, code, minutes, url }) });
      log('poczta: wysłano kod resetu');
    }
  };
}
