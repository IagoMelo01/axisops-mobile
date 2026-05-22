import { buildMultipartFormData } from './helpers';
import api from '../../../api/api';

export default async function processFuelSubmission(entry) {
  const payload = entry?.payload || {};
  const attachments = Array.isArray(entry?.attachments) ? entry.attachments : [];
  const meta = entry?.meta || {};

  const form = await buildMultipartFormData({
    payload,
    attachments,
    meta,
  });

  await api.post('/refuels', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
}
