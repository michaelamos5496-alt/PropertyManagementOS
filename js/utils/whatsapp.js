/**
 * WhatsApp without an account or API: a wa.me link opens WhatsApp (the app
 * on a phone, WhatsApp Web on a computer) in a chat with the tenant, the
 * message already typed. The person still presses Send in WhatsApp, from
 * their own number, so nothing goes out without them seeing it.
 *
 * On phones that can share files (the Web Share API), a PDF can be shared
 * too: the system share sheet opens and the person picks WhatsApp.
 */

/** A phone number as WhatsApp wants it: digits with the country code (Ghana by default). '' if unusable. */
export function waNumber(phone) {
  const raw = String(phone || '').replace(/[\s\-().]/g, '');
  if (/^\+\d{7,15}$/.test(raw)) return raw.slice(1);
  if (/^00\d{7,15}$/.test(raw)) return raw.slice(2);
  if (/^0\d{9}$/.test(raw)) return `233${raw.slice(1)}`;
  if (/^233\d{9}$/.test(raw)) return raw;
  return '';
}

/** https://wa.me/233…?text=… (without a usable number, WhatsApp asks who to send it to). */
export function waLink(phone, text) {
  const number = waNumber(phone);
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

/** Open WhatsApp with the message ready. */
export function openWhatsApp(phone, text) {
  window.open(waLink(phone, text), '_blank', 'noopener');
}

/**
 * Open WhatsApp with a message that is still being prepared (e.g. a receipt
 * being loaded). The tab is opened straight away, inside the click, so the
 * browser doesn't block it; it moves to WhatsApp when the message is ready.
 */
export function openWhatsAppWhenReady(ready) {
  const tab = window.open('', '_blank');
  return Promise.resolve(ready).then(({ phone, text }) => {
    const link = waLink(phone, text);
    if (tab) { tab.opener = null; tab.location.href = link; } else window.open(link, '_blank', 'noopener');
  }, (e) => { tab?.close(); throw e; });
}

/** Can this device share a PDF file to another app? */
export function canShareFiles() {
  try {
    const probe = new File([new Uint8Array(1)], 'probe.pdf', { type: 'application/pdf' });
    return Boolean(navigator.canShare?.({ files: [probe] }));
  } catch {
    return false;
  }
}

/** Share a PDF through the system share sheet. Resolves false if the person closes it. */
export async function sharePdf(blob, filename, text = '') {
  const file = new File([blob], filename, { type: 'application/pdf' });
  try {
    await navigator.share({ files: [file], text, title: filename });
    return true;
  } catch (e) {
    if (e?.name === 'AbortError') return false;
    throw e;
  }
}

/** First name for a greeting ("Ama Boateng" → "Ama"; a company keeps its whole name). */
export const greetingName = (name, isCompany = false) => (isCompany ? String(name || '') : String(name || '').trim().split(/\s+/)[0] || '');
