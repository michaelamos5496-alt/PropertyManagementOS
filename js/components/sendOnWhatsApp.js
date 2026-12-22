/**
 * Send a receipt on WhatsApp from anywhere it is listed: loads the receipt,
 * then opens WhatsApp with the message typed. The person presses Send.
 */
import * as repo from '../services/repository.js';
import { openWhatsAppWhenReady } from '../utils/whatsapp.js';
import { receiptMessage } from './financeViews.js';
import { toast } from './toast.js';

export function sendReceipt(paymentId) {
  return openWhatsAppWhenReady(repo.getReceipt(paymentId).then((r) => {
    if (!r) throw new Error('That receipt could not be found.');
    return { phone: r.tenantPhone, text: receiptMessage(r) };
  })).catch((e) => toast({ tone: 'danger', title: 'Could not open WhatsApp', text: e.message }));
}
