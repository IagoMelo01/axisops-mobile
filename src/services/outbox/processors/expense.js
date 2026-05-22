import api from '../../../api/api';
import { buildMultipartFormData } from './helpers';

export default async function processExpenseSubmission(entry) {
  const payload = entry?.payload || {};
  const attachments = Array.isArray(entry?.attachments) ? entry.attachments : [];
  const meta = entry?.meta || {};

  const form = await buildMultipartFormData({
    payload,
    attachments,
    meta,
  });

  await api.post('/expenses', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
}
